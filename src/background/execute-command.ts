import type { Recovery, Offer, ReopenResult } from './recovery.ts';
import { isImplementedCommand } from '../core/commands.ts';
import { review } from '../core/review.ts';
import type { Confirmation } from '../core/review.ts';
import { safeClosureIds } from '../core/safety.ts';
import { selectTabs } from '../core/select-tabs.ts';
import { isBrowserId, stillSafe, validateSnapshot } from '../browser/tab-snapshot.ts';
import type { ClickedTab, TabBrowser } from '../core/types.ts';

export interface ExecutionResult {
  readonly status: 'ignored' | 'changed' | 'busy' | 'noop' | 'completed' | 'failed' | 'unresolved';
  readonly selected: number;
  readonly removed: number;
  readonly failed: number;
  readonly recovery?: Offer;
  readonly reason?: 'anchor' | 'eligibility' | 'window';
  readonly pending?: number;
  readonly stillOpen?: number;
  readonly skipped?: number;
  readonly stage?: 'query' | 'remove' | 'execution';
}

function empty(status: ExecutionResult['status'], stage?: ExecutionResult['stage']): ExecutionResult {
  return { status, selected: 0, removed: 0, failed: 0, ...(stage === undefined ? {} : { stage }) };
}

// A second remove can force-close a tab with an unanswered prompt. Only
// Chrome settling the original request can release the reservation.
type Reservations = Map<number, Promise<void>>;
function reserve(pending: Reservations, id: number, removal: Promise<void>) {
  pending.set(id, removal);
  const release = () => {
    if (pending.get(id) === removal) pending.delete(id);
  };
  void removal.then(release, release);
}

const expired = Symbol('expired');
async function bounded<T>(work: Promise<T>, ms: number): Promise<T | typeof expired> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof expired>(resolve => {
    timer = setTimeout(() => resolve(expired), ms);
  });
  try { return await Promise.race([work, deadline]); }
  finally { clearTimeout(timer); }
}

export async function executeCommand(
  browser: TabBrowser, commandId: unknown, clicked?: ClickedTab, now: number = Date.now(), confirmation?: Confirmation,
  pending: Reservations = new Map(), timeoutMs = 5000, recovery?: Recovery,
): Promise<ExecutionResult> {
  if (!isImplementedCommand(commandId)) return empty('ignored');
  if (!isBrowserId(clicked?.id) || !isBrowserId(clicked?.windowId)) return empty('noop');
  let snapshot;
  try {
    const raw = await bounded(browser.query({ windowId: clicked.windowId }), timeoutMs);
    if (raw === expired) return empty('failed', 'query');
    snapshot = validateSnapshot(raw, clicked.windowId);
  } catch { return empty('failed', 'query'); }
  if (!snapshot) return empty(confirmation ? 'changed' : 'noop');
  const anchor = snapshot.tabs.find(tab => tab.id === clicked.id);
  if (!anchor) return confirmation ? { ...empty('changed'), reason: 'anchor' } : empty('noop');
  let selected: readonly number[];
  if (confirmation) {
    const fresh = review(snapshot, commandId, now);
    const allowed = new Set(fresh.selected);
    const checked = new Set(confirmation.selected);
    if (anchor.id !== fresh.anchorId || confirmation.anchorId !== fresh.anchorId)
      return { ...empty('changed'), reason: 'anchor' };
    if ((checked.has(anchor.id) && confirmation.includeActive !== true) ||
        checked.size !== confirmation.selected.length || !confirmation.selected.every(id => allowed.has(id)))
      return { ...empty('changed'), reason: 'eligibility' };
    if (confirmation.windowId !== fresh.windowId || confirmation.command !== commandId ||
        confirmation.revision !== fresh.revision) return { ...empty('changed'), reason: 'window' };
    selected = fresh.selected.filter(id => checked.has(id));
  } else {
    const active = snapshot.tabs.find(tab => tab.active)!;
    selected = safeClosureIds(snapshot, selectTabs(snapshot, anchor.id, commandId, now))
      .filter(id => id !== anchor.id && id !== active.id);
  }
  if (selected.length === 0) return empty('noop');
  const saved = browser.reserved ? await bounded(browser.reserved(selected), timeoutMs) : new Set<number>();
  if (saved === expired) return empty('failed', 'query');
  const protectedIds = saved;
  const windowId = snapshot.windowId;
  const byId = new Map(snapshot.tabs.map(tab => [tab.id, tab]));
  const unresolved = new Set<number>();
  const late = new Map<number, Promise<void>>();
  const confirmed = new Set<number>();
  // Closing the active tab automatically activates a neighbour. Wait for
  // the background tabs to finish before closing an opted-in current tab.
  const queue = selected.filter(id => id !== anchor.id);
  let next = 0;
  let failed = 0;
  let skipped = 0;
  async function removeNext(): Promise<void> {
    while (!late.size) {
      const id = queue[next];
      if (id === undefined) return;
      next++;
      if (pending.has(id) || protectedIds.has(id)) { unresolved.add(id); continue; }
      // A previous removal may have waited on a dialog. Recheck the actual
      // target just before dispatch, without relying on shifting tab indices.
      try {
        const live = await bounded(browser.get(id), timeoutMs);
        if (late.size) return;
        if (live === expired || !stillSafe(live, byId.get(id)!)) { skipped++; continue; }
      } catch { skipped++; continue; }
      try {
        const removal = browser.remove(id);
        const confirmation = browser.confirm?.(id, removal, timeoutMs * 2) ?? removal;
        // A navigation may invalidate recovery before the removal settles.
        void confirmation.catch(() => {});
        if (await bounded(removal, timeoutMs) === expired) {
          unresolved.add(id);
          late.set(id, confirmation);
          reserve(pending, id, removal);
          if (browser.protect) await bounded(browser.protect(id, removal), timeoutMs).catch(() => {});
        } else {
          await confirmation;
          confirmed.add(id);
        }
      } catch { failed++; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => removeNext()));
  if (selected.includes(anchor.id)) {
    queue.push(anchor.id);
    await removeNext();
  }
  const removed = confirmed.size;
  const batch = (removed || late.size) && recovery
    ? await recovery.record(windowId, snapshot.tabs.filter(t => confirmed.has(t.id)),
        Array.from(late, ([id, removal]) => ({ tab: byId.get(id)!, removal }))).catch(() => undefined)
    : undefined;
  const available = batch ? { recovery: batch } : {};
  if (unresolved.size) {
    const result = {
      ...available, status: 'unresolved', selected: selected.length, removed, failed,
      pending: unresolved.size, skipped: selected.length - removed - failed - unresolved.size,
    } as const;
    // A missing ID can also mean a move. Count only confirmed removals as closed.
    try {
      const raw = await bounded(browser.query({ windowId }), timeoutMs);
      const latest = raw === expired ? undefined : validateSnapshot(raw, windowId);
      if (latest) return { ...result, stillOpen: latest.tabs.filter(t => unresolved.has(t.id)).length };
    } catch { /* Preserve partial counts if the window disappeared. */ }
    return result;
  }
  return { ...available, status: failed > 0 ? 'failed' : 'completed', selected: selected.length, removed, failed,
    ...(skipped ? { skipped } : {}),
    ...(failed > 0 ? { stage: 'remove' as const } : {}) };
}

export function createCommandExecutor(browser: TabBrowser, clock: () => number = Date.now, timeoutMs = 5000, recovery?: Recovery) {
  const pending: Reservations = new Map();
  let running = false;
  const execute = async (commandId: unknown, clicked?: ClickedTab, confirmation?: Confirmation): Promise<ExecutionResult> => {
    if (!isImplementedCommand(commandId)) return empty('ignored');
    if (running) return empty('busy');
    running = true; // Acquire before the first await (including the snapshot query).
    try { return await executeCommand(browser, commandId, clicked, clock(), confirmation, pending, timeoutMs, recovery); }
    catch { return empty('failed', 'execution'); }
    finally { running = false; }
  };
  async function reopen(request: Offer): Promise<ReopenResult> {
    if (!recovery) return { status: 'unavailable' };
    if (running) return { status: 'busy' };
    running = true;
    try { return await recovery.reopen(request); }
    catch { return { status: 'unavailable' }; }
    finally { running = false; }
  }
  return Object.assign(execute, { reopen });
}
