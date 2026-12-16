import { isBrowserId } from '../browser/tab-snapshot.ts';
import { isImplementedCommand } from './commands.ts';
import type { CommandId } from './commands.ts';
import type { Snapshot } from './types.ts';
import { selectTabs } from './select-tabs.ts';
import { safeClosureIds } from './safety.ts';

export interface Confirmation {
  command: CommandId;
  windowId: number;
  anchorId: number;
  revision: string;
  selected: number[];
  includeActive?: boolean;
}

export function isConfirmation(value: unknown): value is Confirmation {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<Confirmation>;
  return isImplementedCommand(request.command) && isBrowserId(request.windowId) &&
    isBrowserId(request.anchorId) && typeof request.revision === 'string' &&
    (request.includeActive === undefined || typeof request.includeActive === 'boolean') &&
    Array.isArray(request.selected) && request.selected.length > 0 &&
    request.selected.every(isBrowserId) && new Set(request.selected).size === request.selected.length;
}

// Shared by the popup and worker. Compare committed pages and strip order as
// well as eligibility. A navigation can keep a tab ID and still change the page.
export function review(snapshot: Snapshot, command: CommandId, now = Date.now()): Confirmation {
  const anchorId = snapshot.tabs.find(tab => tab.active)!.id;
  const selected = [...safeClosureIds(snapshot, selectTabs(snapshot, anchorId, command, now))];
  const revision = JSON.stringify([snapshot.windowId, anchorId, command, selected,
    snapshot.tabs.map(tab => [tab.id, tab.index, tab.url, !!tab.navigating, tab.pinned, tab.groupId])]);
  return { command, windowId: snapshot.windowId, anchorId, revision, selected };
}
