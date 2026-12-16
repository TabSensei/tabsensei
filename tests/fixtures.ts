import type { Tab } from '../src/core/types.ts';
export function tab(id: number, index: number, overrides: Partial<Tab> = {}): Tab {
  return { id, index, windowId: 7, pinned: false, active: id === 1, ...overrides };
}

export function lookup(tabs: readonly unknown[]) {
  return async (id: number) => tabs.find(t => (t as Tab | null)?.id === id);
}

export function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
