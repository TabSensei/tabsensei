import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeCommand } from '../../src/background/execute-command.ts';
import type { TabBrowser } from '../../src/core/types.ts';
import { tab, lookup } from '../fixtures.ts';

function browser(raw: unknown[], failId?: number) {
  const queries: unknown[] = [];
  const removed: number[] = [];
  const api: TabBrowser = {
    get: lookup(raw),
    async query(query) { queries.push(query); return raw; },
    async remove(id) { removed.push(id); if (id === failId) throw new Error('Vanished'); },
  };
  return { api, queries, removed };
}

test('queries clicked window and ignores stale event fields', async () => {
  const fixture = browser([tab(3, 2), tab(1, 0), tab(2, 1), tab(4, 3), tab(5, 4, { windowId: 8 })]);
  const stale = { id: 2, windowId: 7, index: 99, pinned: true, active: true };
  assert.deepEqual(await executeCommand(fixture.api, 'tabs-right', stale),
    { status: 'completed', selected: 2, removed: 2, failed: 0 });
  assert.deepEqual(fixture.queries, [{ windowId: 7 }]);
  assert.deepEqual(fixture.removed, [3, 4]);
});

test('pinned clicked tab is a valid anchor; all pins are retained', async () => {
  const fixture = browser([tab(1, 0, { pinned: true }), tab(2, 1, { pinned: true }), tab(3, 2)]);
  await executeCommand(fixture.api, 'tabs-right', { id: 1, windowId: 7 });
  assert.deepEqual(fixture.removed, [3]);
});

test('supplied missing/moved tab never falls back to active', async () => {
  const fixture = browser([tab(1, 0), tab(2, 1), tab(9, 2, { windowId: 8 })]);
  for (const id of [9, 999]) {
    assert.equal((await executeCommand(fixture.api, 'tabs-right', { id, windowId: 7 })).status, 'noop');
  }
  assert.deepEqual(fixture.removed, []);
});

test('absent context never targets another window', async () => {
  const fixture = browser([tab(2, 0), tab(1, 1), tab(3, 2)]);
  assert.equal((await executeCommand(fixture.api, 'tabs-right')).status, 'noop');
  assert.deepEqual(fixture.queries, []);
  assert.deepEqual(fixture.removed, []);
});

test('malformed supplied context causes no browser query or fallback', async () => {
  const fixture = browser([tab(1, 0), tab(2, 1)]);
  for (const clicked of [{ windowId: 7 }, { id: -1, windowId: 7 }, { id: 1, windowId: -1 }]) {
    assert.equal((await executeCommand(fixture.api, 'tabs-right', clicked)).status, 'noop');
  }
  assert.deepEqual(fixture.queries, []);
});

test('unknown IDs, parents and future commands do not query or remove', async () => {
  const fixture = browser([tab(1, 0), tab(2, 1)]);
  for (const id of ['close-tabs', 'not-viewed', 'future-command', 'unknown', 1, undefined]) {
    assert.equal((await executeCommand(fixture.api, id)).status, 'ignored');
  }
  assert.deepEqual(fixture.queries, []);
  assert.deepEqual(fixture.removed, []);
});

test('zero matches and invalid snapshots are successful no-ops', async () => {
  for (const raw of [[tab(1, 0)], [tab(1, 0), tab(2, 1, { pinned: true })], [], [{ ...tab(1, 0), pinned: undefined }]]) {
    const fixture = browser(raw);
    assert.equal((await executeCommand(fixture.api, 'tabs-right', { id: 1, windowId: 7 })).status, 'noop');
    assert.deepEqual(fixture.removed, []);
  }
});

test('query failure closes nothing and reports failure', async () => {
  const fixture = browser([]);
  fixture.api.query = () => Promise.reject(new Error('Window vanished'));
  assert.equal((await executeCommand(fixture.api, 'tabs-right', { id: 1, windowId: 7 })).status, 'failed');
  assert.deepEqual(fixture.removed, []);
});

test('one removal failure does not prevent remaining attempts', async () => {
  const fixture = browser([tab(1, 0), tab(2, 1), tab(3, 2)], 2);
  assert.deepEqual(await executeCommand(fixture.api, 'tabs-right', { id: 1, windowId: 7 }),
    { status: 'failed', selected: 2, removed: 1, failed: 1, stage: 'remove' });
  assert.deepEqual(fixture.removed, [2, 3]);
});
