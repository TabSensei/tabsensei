import type { Snapshot, Tab } from '../core/types.ts';

export function isBrowserId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Keep only a flag. A pending destination is never used for matching or recovery.
function navigating(item: Record<string, unknown>) {
  return !!item['pendingUrl'] || item['url'] === '' || item['status'] === 'loading';
}

export function stillSafe(item: unknown, expected: Tab): boolean {
  return record(item) && item['id'] === expected.id && item['windowId'] === expected.windowId &&
    item['pinned'] === false && item['active'] === expected.active && !navigating(item) &&
    item['url'] === expected.url && item['groupId'] === expected.groupId &&
    item['incognito'] === expected.incognito;
}

// Reject ambiguity rather than silently losing a tab that could affect safety.
export function validateSnapshot(raw: readonly unknown[], windowId?: number): Snapshot | undefined {
  const expectedWindow = windowId ?? (record(raw[0]) ? raw[0]['windowId'] : undefined);
  if (!isBrowserId(expectedWindow)) return undefined;
  const tabs: Tab[] = [];
  const ids = new Set<number>();
  const indices = new Set<number>();
  for (const item of raw) {
    if (!record(item) || !isBrowserId(item['windowId'])) return undefined;
    if (item['windowId'] !== expectedWindow) {
      if (windowId === undefined) return undefined;
      continue;
    }
    const { id, index, active, pinned } = item;
    if (!isBrowserId(id) || !isBrowserId(index) ||
        typeof active !== 'boolean' || typeof pinned !== 'boolean' ||
        ids.has(id) || indices.has(index)) return undefined;
    ids.add(id);
    indices.add(index);
    tabs.push(Object.freeze({ id, windowId: expectedWindow, index, active, pinned,
      ...(navigating(item) ? { navigating: true } : {}),
      ...(typeof item['incognito'] === 'boolean' ? { incognito: item['incognito'] } : {}),
      ...(typeof item['url'] === 'string' ? { url: item['url'] } : {}),
      ...(typeof item['groupId'] === 'number' && Number.isSafeInteger(item['groupId']) && item['groupId'] >= -1
        ? { groupId: item['groupId'] } : {}),
      ...(typeof item['lastAccessed'] === 'number' && Number.isFinite(item['lastAccessed']) && item['lastAccessed'] >= 0
        ? { lastActivated: item['lastAccessed'] } : {}),
      ...(typeof item['discarded'] === 'boolean' ? { discarded: item['discarded'] } : {}),
      ...(typeof item['audible'] === 'boolean' ? { audible: item['audible'] } : {}),
      ...(record(item['mutedInfo']) && typeof item['mutedInfo']['muted'] === 'boolean'
        ? { muted: item['mutedInfo']['muted'] } : {}),
    }));
  }
  if (tabs.filter(tab => tab.active).length !== 1) return undefined;
  tabs.sort((a, b) => a.index - b.index);
  return Object.freeze({ windowId: expectedWindow, tabs: Object.freeze(tabs) });
}
