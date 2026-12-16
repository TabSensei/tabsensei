import type { Snapshot } from './types.ts';

export function safeClosureIds(snapshot: Snapshot, candidates: readonly number[]): readonly number[] {
  const requested = new Set(candidates);
  const windowTabs = snapshot.tabs.filter(tab => tab.windowId === snapshot.windowId);
  const closable = windowTabs.filter(tab => requested.has(tab.id) && !tab.pinned && !tab.navigating);
  const wouldEmpty = closable.length === windowTabs.length;
  return Object.freeze(closable.filter(tab => !(wouldEmpty && tab.active)).map(tab => tab.id));
}
