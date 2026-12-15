import type { Tab } from '../src/core/types.ts';
export function tab(id: number, index: number, overrides: Partial<Tab> = {}): Tab {
  return { id, index, windowId: 7, pinned: false, active: id === 1, ...overrides };
}
