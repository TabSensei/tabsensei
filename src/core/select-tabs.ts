import { INACTIVITY_AGES } from './commands.ts';
import type { CommandId } from './commands.ts';
import type { Snapshot, Tab } from './types.ts';
import { urlKeys } from './url-matching.ts';

export function selectTabsToRight(snapshot: Snapshot, clickedId: number): readonly number[] {
  const clicked = snapshot.tabs.find(tab => tab.id === clickedId);
  if (!clicked) return Object.freeze([]);
  return Object.freeze(snapshot.tabs
    .filter(tab => tab.windowId === snapshot.windowId && tab.index > clicked.index)
    .map(tab => tab.id));
}

export function selectTabs(snapshot: Snapshot, clickedId: number, command: CommandId, now?: number): readonly number[] {
  const tabs = snapshot.tabs.filter(tab => tab.windowId === snapshot.windowId);
  const clicked = tabs.find(tab => tab.id === clickedId);
  if (!clicked) return Object.freeze([]);
  const ids = (predicate: (tab: Tab) => boolean) => Object.freeze(tabs.filter(predicate).map(tab => tab.id));
  switch (command) {
    case 'tabs-right': return selectTabsToRight(snapshot, clickedId);
    case 'tabs-left': return ids(tab => tab.index < clicked.index);
    case 'other-tabs': return ids(tab => tab.id !== clickedId);
    case 'same-group': return clicked.groupId !== undefined && clicked.groupId >= 0
      ? ids(tab => tab.id !== clickedId && tab.groupId === clicked.groupId) : Object.freeze([]);
    case 'ungrouped': return ids(tab => tab.groupId === -1);
    case 'discarded': return ids(tab => tab.discarded === true);
    case 'audible': return ids(tab => tab.audible === true && tab.muted === false);
    case 'not-viewed-hour':
    case 'not-viewed-day':
    case 'not-viewed-week': {
      if (now === undefined || !Number.isFinite(now) || now < 0) return Object.freeze([]);
      const cutoff = now - INACTIVITY_AGES[command];
      return ids(tab => !tab.active && !tab.audible && tab.lastActivated !== undefined &&
        Number.isFinite(tab.lastActivated) && tab.lastActivated >= 0 &&
        tab.lastActivated <= now && tab.lastActivated < cutoff);
    }
    case 'all-duplicates': {
      const survivors = new Map<string, Tab>();
      const closed: number[] = [];
      for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
        const key = urlKeys(tab.url)?.page;
        if (tab.navigating || tab.pinned || key === undefined) continue;
        const survivor = survivors.get(key);
        if (!survivor) survivors.set(key, tab);
        else if (tab.active) { closed.push(survivor.id); survivors.set(key, tab); }
        else closed.push(tab.id);
      }
      return Object.freeze(closed);
    }
    case 'same-host': return matching('host');
    case 'same-domain': return matching('domain');
    case 'duplicates-page': return matching('page');
    default: {
      const unhandled: never = command;
      throw new Error(`Unhandled command: ${unhandled}`);
    }
  }
  function matching(field: 'host' | 'domain' | 'page'): readonly number[] {
    const keys = clicked?.navigating ? undefined : urlKeys(clicked?.url);
    if (!keys) return Object.freeze([]);
    return ids(tab => tab.id !== clickedId && urlKeys(tab.url)?.[field] === keys[field]);
  }
}
