import type { Tab } from '../core/types.ts';
import { isBrowserId } from '../browser/tab-snapshot.ts';

export const RECOVERY_KEY = 'lastCleanup';
export const RECOVERY_MS = 5 * 60 * 1000;

interface Page { index: number; url: string }
interface Identity { batchId: string; windowId: number; expiresAt: number }
interface Batch extends Identity { pages: Page[] }

// Only these fields cross the worker boundary. Never accept URLs from a popup.
export interface Offer extends Identity { count: number }
export type ForgetResult = 'forgotten' | 'expired' | 'unavailable';
export interface ReopenResult {
  status: 'finished' | 'expired' | 'closed' | 'busy' | 'unavailable';
  reopened?: number;
  retry?: Offer;
}

export interface RecoveryApi {
  read(): Promise<unknown>;
  write(batch: Batch): Promise<void>;
  remove(): Promise<void>;
  schedule(when: number): Promise<void>;
  cancelAlarm(): Promise<void>;
  normalWindow(windowId: number): Promise<boolean>;
  open(windowId: number, page: Page): Promise<void>;
}

export const chromeRecovery: RecoveryApi = {
  async read() { return (await chrome.storage.session.get(RECOVERY_KEY))[RECOVERY_KEY]; },
  write: batch => chrome.storage.session.set({ [RECOVERY_KEY]: batch }),
  remove: () => chrome.storage.session.remove(RECOVERY_KEY),
  schedule: when => chrome.alarms.create(RECOVERY_KEY, { when }),
  async cancelAlarm() { await chrome.alarms.clear(RECOVERY_KEY); },
  async normalWindow(windowId) {
    const win = await chrome.windows.get(windowId);
    return win.id === windowId && win.incognito === false;
  },
  async open(windowId, { url, index }) {
    await chrome.tabs.create({ windowId, url, index, active: false });
  },
};

function eligible(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const page = new URL(url);
    return (page.protocol === 'https:' || page.protocol === 'http:') && !page.username && !page.password;
  } catch { return false; }
}

function valid(value: unknown): value is Batch {
  if (!value || typeof value !== 'object') return false;
  const batch = value as Partial<Batch>;
  return typeof batch.batchId === 'string' && !!batch.batchId &&
    isBrowserId(batch.windowId) && Number.isSafeInteger(batch.expiresAt) &&
    Array.isArray(batch.pages) && batch.pages.length > 0 &&
    batch.pages.every(page => isBrowserId(page?.index) && eligible(page?.url));
}

function offer({ batchId, windowId, expiresAt, pages }: Batch): Offer {
  return { batchId, windowId, expiresAt, count: pages.length };
}

function matches(batch: Batch, request: Identity) {
  return batch.batchId === request.batchId && batch.windowId === request.windowId &&
    batch.expiresAt === request.expiresAt;
}

export function createRecovery(api: RecoveryApi, now = Date.now) {
  // Serialize read/modify/write across alarm, window removal and popup events.
  // A late alarm must never delete a newer batch.
  let pending = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = pending.then(work);
    pending = result.then(() => {}, () => {});
    return result;
  }

  async function current() {
    const batch = await api.read();
    if (batch === undefined) return;
    if (valid(batch)) {
      const remaining = batch.expiresAt - now();
      // A backward clock jump must not turn five minutes into hours.
      if (remaining > 0 && remaining <= RECOVERY_MS) return batch;
    }
    await api.remove();
  }

  // Keep only eligible outstanding addresses in worker memory. A promise
  // that never settles holds a token, not the snapshot or a page address.
  let waiting: (Identity & { pages: Map<symbol, Page>; started: boolean }) | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function forgetWaiting() {
    clearTimeout(expiry);
    waiting = undefined;
  }

  async function save(batch: Batch) {
    await api.schedule(batch.expiresAt);
    await api.write(batch);
    return offer(batch);
  }

  function settle(token: symbol, closed: boolean) {
    return serial(async () => {
      const group = waiting;
      const page = group?.pages.get(token);
      if (!page || !group) return;
      group.pages.delete(token);
      if (!group.pages.size) forgetWaiting();
      const { batchId, windowId, expiresAt } = group;
      if (!closed || now() >= expiresAt || !await api.normalWindow(windowId)) return;
      const previous = await current();
      if (group.started && (!previous || !matches(previous, group))) return;
      // A late result alone cannot displace a previous recoverable cleanup.
      if (!group.started && previous) return;
      const remaining = expiresAt - now();
      if (remaining <= 0 || remaining > RECOVERY_MS) return;
      const pages = [...(previous?.pages ?? []), page].sort((a, b) => a.index - b.index);
      await save({ batchId, windowId, expiresAt, pages });
      group.started = true;
    });
  }

  function watch(token: symbol, removal: Promise<void>) {
    void removal.then(() => settle(token, true), () => settle(token, false)).catch(() => {});
  }

  function record(windowId: number, closed: readonly Tab[],
    late: readonly { tab: Tab; removal: Promise<void> }[] = []) {
    return serial(async () => {
      const regular = (tab: Tab) => tab.windowId === windowId && tab.incognito === false;
      if (!closed.every(regular) || !late.every(item => regular(item.tab)) || (!closed.length && !late.length)) return;
      forgetWaiting();
      if (closed.length) await api.remove();
      const pages = closed.flatMap(({ index, url }) => eligible(url) ? [{ index, url }] : []);
      const outstanding = new Map<symbol, Page>();
      for (const { tab, removal } of late) {
        if (!eligible(tab.url)) continue;
        const token = Symbol();
        outstanding.set(token, { index: tab.index, url: tab.url });
        watch(token, removal);
      }
      if ((!pages.length && !outstanding.size) || !await api.normalWindow(windowId)) return;
      const expiresAt = now() + RECOVERY_MS;
      // A stale popup must never clear a replacement with the same count and deadline.
      const identity = { batchId: crypto.randomUUID(), windowId, expiresAt };
      const result = pages.length ? await save({ ...identity, pages }) : undefined;
      if (outstanding.size) {
        waiting = { ...identity, pages: outstanding, started: !!result };
        expiry = setTimeout(forgetWaiting, Math.min(RECOVERY_MS, Math.max(0, expiresAt - now())));
        // Node test runners should be able to exit with an unanswered prompt.
        (expiry as { unref?: () => void }).unref?.();
      }
      return result;
    });
  }

  function inspect(windowId: number) {
    return serial(async () => {
      const batch = await current();
      if (batch?.windowId === windowId && await api.normalWindow(windowId)) return offer(batch);
    });
  }

  function forget(request: Offer): Promise<ForgetResult> {
    return serial(async () => {
      const batch = await current();
      if (!batch || !matches(batch, request)) return 'expired';
      // Forget the whole cleanup, even if a late confirmation changed its count.
      await api.remove();
      if (waiting?.batchId === batch.batchId) forgetWaiting();
      // An overdue alarm is harmless if Chrome cannot cancel it.
      await api.cancelAlarm().catch(() => {});
      return 'forgotten';
    });
  }

  function reopen(request: Offer): Promise<ReopenResult> {
    return serial<ReopenResult>(async () => {
      const batch = await current();
      if (!batch || !matches(batch, request) ||
          batch.pages.length !== request.count) return { status: 'expired' };

      // Accept the whole request before expiry. Never truncate an accepted
      // restore or let a late confirmation recreate a claimed batch.
      if (waiting?.started) forgetWaiting();
      // Claim before creating tabs. If the worker dies midway, replaying the
      // same request cannot open duplicates. Only explicit failures may retry.
      await api.remove();
      const normal = () => api.normalWindow(batch.windowId).catch(() => false);
      if (!await normal()) return { status: 'closed' };
      const failed: Page[] = [];
      let reopened = 0;
      for (const page of batch.pages) {
        try {
          await api.open(batch.windowId, page);
          reopened++;
        } catch { failed.push(page); }
      }
      if (!failed.length) return { status: 'finished', reopened };
      if (!await normal()) return { status: 'closed', reopened };
      if (now() >= batch.expiresAt) return { status: 'expired', reopened };
      const remainder = { ...batch, pages: failed };
      try { await api.write(remainder); }
      catch { return { status: 'unavailable', reopened }; }
      return { status: 'finished', reopened, retry: offer(remainder) };
    });
  }

  function discard(closedWindowId?: number) {
    return serial(async () => {
      const batch = await current();
      if (waiting && (waiting.windowId === closedWindowId || waiting.expiresAt <= now())) forgetWaiting();
      if (!batch) return;
      if (batch.windowId === closedWindowId) await api.remove();
      else if (closedWindowId === undefined) {
        // An early wake or clock adjustment must not orphan session data.
        try { await api.schedule(batch.expiresAt); }
        catch { await api.remove(); }
      }
    });
  }
  return { record, inspect, reopen, forget, discard };
}

export type Recovery = ReturnType<typeof createRecovery>;
