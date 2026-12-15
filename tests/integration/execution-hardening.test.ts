import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommandExecutor } from '../../src/background/execute-command.ts';
import { tab } from '../fixtures.ts';

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('overlaps are ignored during query and removal; four attempts maximum in flight', async () => {
  const query = deferred<unknown[]>(); let queries = 0;
  const attempts: number[] = []; const pending = new Map<number, ReturnType<typeof deferred<void>>>();
  let active = 0; let maxActive = 0;
  const execute = createCommandExecutor({
    query() { queries++; return query.promise; },
    async remove(id) {
      attempts.push(id); active++; maxActive = Math.max(maxActive, active);
      const removal = deferred<void>(); pending.set(id, removal);
      try { await removal.promise; } finally { active--; }
    },
  });
  const first = execute('tabs-right', { id: 1, windowId: 7 });
  assert.equal((await execute('other-tabs', { id: 1, windowId: 7 })).status, 'busy');
  assert.equal((await execute('close-tabs')).status, 'ignored');
  assert.equal(queries, 1);
  query.resolve(Array.from({ length: 11 }, (_, index) => tab(index + 1, index)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(attempts, [2, 3, 4, 5]);
  assert.equal((await execute('tabs-right', { id: 1, windowId: 7 })).status, 'busy');
  pending.get(2)!.reject(new Error('Tab vanished'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(attempts, [2, 3, 4, 5, 6]);
  // Resolve successive batches until all ten selected IDs have each been attempted.
  for (let batch = 0; batch < 3; batch++) {
    for (const removal of pending.values()) removal.resolve();
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(await first, { status: 'failed', selected: 10, removed: 9, failed: 1, stage: 'remove' });
  assert.equal(maxActive, 4); assert.equal(new Set(attempts).size, 10);
  assert.deepEqual(attempts, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  // A new no-op proves the guard was released after partial failure.
  assert.equal((await execute('tabs-right', { id: 11, windowId: 7 })).status, 'noop');
});

test('query rejection, synchronous throw, malformed snapshot and clock error all release guard', async () => {
  for (const kind of ['rejection', 'throw', 'malformed', 'clock']) {
    let first = true; let clockFirst = true;
    const execute = createCommandExecutor({
      query() {
        if (first) { first = false;
          if (kind === 'throw') throw new Error('query');
          if (kind === 'rejection') return Promise.reject(new Error('query'));
          if (kind === 'malformed') return Promise.resolve([null]);
        }
        return Promise.resolve([tab(1, 0)]);
      }, async remove() { assert.fail('No tab should close'); },
    }, () => { if (clockFirst && kind === 'clock') { clockFirst = false; throw new Error('clock'); } return 0; });
    const result = await execute('tabs-right', { id: 1, windowId: 7 });
    assert.equal(result.status, kind === 'malformed' ? 'noop' : 'failed');
    assert.equal((await execute('tabs-right', { id: 1, windowId: 7 })).status, 'noop');
  }
});

test('synchronous remove failure still attempts every selected ID exactly once', async () => {
  const attempts: number[] = [];
  const execute = createCommandExecutor({ async query() { return [tab(1, 0), tab(2, 1), tab(3, 2)]; },
    remove(id) { attempts.push(id); throw new Error('synthetic'); } });
  assert.equal((await execute('tabs-right', { id: 1, windowId: 7 })).failed, 2);
  assert.deepEqual(attempts, [2, 3]);
  assert.equal((await execute('tabs-right', { id: 3, windowId: 7 })).status, 'noop');
});
