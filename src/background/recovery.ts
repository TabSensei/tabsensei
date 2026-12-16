import type { Tab } from '../core/types.ts';
import { isBrowserId } from '../browser/tab-snapshot.ts';

export const RECOVERY_KEY = 'lastCleanup';
export const RECOVERY_MS = 5 * 60 * 1000;

interface Page { index: number; url: string }
interface Batch { windowId: number; expiresAt: number; pages: Page[] }

// Only these fields cross the worker boundary. Never accept URLs from a popup.
export interface Offer { windowId: number; expiresAt: number; count: number }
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
  normalWindow(windowId: number): Promise<boolean>;
  open(windowId: number, page: Page): Promise<void>;
}

export const chromeRecovery: RecoveryApi = {
  async read() { return (await chrome.storage.session.get(RECOVERY_KEY))[RECOVERY_KEY]; },
  write: batch => chrome.storage.session.set({ [RECOVERY_KEY]: batch }),
  remove: () => chrome.storage.session.remove(RECOVERY_KEY),
  schedule: when => chrome.alarms.create(RECOVERY_KEY, { when }),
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
  return isBrowserId(batch.windowId) && Number.isSafeInteger(batch.expiresAt) &&
    Array.isArray(batch.pages) && batch.pages.length > 0 &&
    batch.pages.every(page => isBrowserId(page?.index) && eligible(page?.url));
}

function offer({ windowId, expiresAt, pages }: Batch): Offer {
  return { windowId, expiresAt, count: pages.length };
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
    if (valid(batch) && batch.expiresAt > now()) return batch;
    await api.remove();
  }

  function record(windowId: number, closed: readonly Tab[]) {
    return serial(async () => {
      if (!closed.length || closed.some(tab => tab.windowId !== windowId || tab.incognito !== false)) return;
      const pages = closed.flatMap(({ index, url }) => eligible(url) ? [{ index, url }] : []);
      await api.remove();
      if (!pages.length || !await api.normalWindow(windowId)) return;
      const batch = { windowId, expiresAt: now() + RECOVERY_MS, pages };
      // Never retain URLs without a scheduled wake-up to discard them.
      await api.schedule(batch.expiresAt);
      await api.write(batch);
      return offer(batch);
    });
  }

  function inspect(windowId: number) {
    return serial(async () => {
      const batch = await current();
      if (batch?.windowId === windowId && await api.normalWindow(windowId)) return offer(batch);
    });
  }

  function reopen(request: Offer): Promise<ReopenResult> {
    return serial<ReopenResult>(async () => {
      const batch = await current();
      if (!batch || batch.windowId !== request.windowId || batch.expiresAt !== request.expiresAt ||
          batch.pages.length !== request.count) return { status: 'expired' };

      // Claim before creating tabs. If the worker dies midway, replaying the
      // same request cannot open duplicates. Only explicit failures may retry.
      await api.remove();
      const normal = () => api.normalWindow(batch.windowId).catch(() => false);
      if (!await normal()) return { status: 'closed' };
      const failed: Page[] = [];
      let reopened = 0;
      for (const page of batch.pages) {
        if (now() >= batch.expiresAt) return { status: 'expired', reopened };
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
      if (batch && batch.windowId === closedWindowId) await api.remove();
    });
  }
  return { record, inspect, reopen, discard };
}

export type Recovery = ReturnType<typeof createRecovery>;
