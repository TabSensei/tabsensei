import type { Recovery, Offer, ReopenResult } from './recovery.ts';
import { isImplementedCommand } from '../core/commands.ts';
import { review } from '../core/review.ts';
import type { Confirmation } from '../core/review.ts';
import { safeClosureIds } from '../core/safety.ts';
import { selectTabs } from '../core/select-tabs.ts';
import { isBrowserId, validateSnapshot } from '../browser/tab-snapshot.ts';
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

// A timeout cannot cancel Chrome's request. Keep its ID reserved until Chrome
// settles the original promise, even after the caller receives its final result.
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
  pending = new Set<number>(), timeoutMs = 5000, recovery?: Recovery,
): Promise<ExecutionResult> {
  if (!isImplementedCommand(commandId)) return empty('ignored');
  if (clicked !== undefined && (!isBrowserId(clicked?.id) || !isBrowserId(clicked?.windowId))) return empty('noop');
  let snapshot;
  try {
    const query = clicked === undefined ? { currentWindow: true as const } : { windowId: clicked.windowId };
    const raw = await bounded(browser.query(query), timeoutMs);
    if (raw === expired) return empty('failed', 'query');
    snapshot = validateSnapshot(raw, clicked?.windowId);
  } catch { return empty('failed', 'query'); }
  if (!snapshot) return empty(confirmation ? 'changed' : 'noop');
  const anchor = clicked === undefined
    ? snapshot.tabs.find(tab => tab.active)
    : snapshot.tabs.find(tab => tab.id === clicked.id);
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
  const windowId = snapshot.windowId;
  const unresolved = new Set<number>();
  let next = 0;
  const confirmed = new Set<number>();
  let failed = 0;
  async function removeNext(): Promise<void> {
    while (!unresolved.size) {
      const id = selected[next++];
      if (id === undefined) return;
      if (pending.has(id)) { unresolved.add(id); return; }
      pending.add(id);
      try {
        const removal = Promise.resolve().then(() => browser.remove(id)).finally(() => pending.delete(id));
        if (await bounded(removal, timeoutMs) === expired) unresolved.add(id);
        else confirmed.add(id);
      } catch { failed++; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, selected.length) }, () => removeNext()));
  const removed = confirmed.size;
  const batch = removed && recovery
    ? await recovery.record(windowId, snapshot.tabs.filter(t => confirmed.has(t.id))).catch(() => undefined)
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
    ...(failed > 0 ? { stage: 'remove' as const } : {}) };
}

export function createCommandExecutor(browser: TabBrowser, clock: () => number = Date.now, timeoutMs = 5000, recovery?: Recovery) {
  const pending = new Set<number>();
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
