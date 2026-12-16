import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCommandExecutor } from '../../src/background/execute-command.ts';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { COMMANDS } from '../../src/core/commands.ts';
import { isConfirmation, review } from '../../src/core/review.ts';
import { tab, lookup, deferred } from '../fixtures.ts';

const tabs = [
  tab(5, 0, { url: 'https://example.org', pinned: true }),
  tab(2, 1, { url: 'https://example.org' }),
  tab(1, 2, { url: 'https://example.org' }),
  tab(3, 3, { url: 'https://example.org/' }),
  tab(4, 4, { url: 'https://example.org/#other' }),
];
const snapshot = validateSnapshot(tabs)!;
const plan = review(snapshot, 'all-duplicates');
const anchor = { id: plan.anchorId, windowId: plan.windowId };

test('preview and immediate cleanup agree on eligible IDs for every command', async () => {
  for (const { id } of COMMANDS) {
    const removed: number[] = [];
    const execute = createCommandExecutor({ get: lookup(tabs), async query() { return tabs; }, async remove(id) { removed.push(id); } });
    await execute(id, anchor);
    assert.deepEqual(review(snapshot, id).selected, removed, id);
  }
});

test('reviewed removal can only narrow a valid set, even on partial failure', async () => {
  assert.deepEqual(plan.selected, [2, 3]);
  const removed: number[] = [];
  const execute = createCommandExecutor({ get: lookup(tabs), async query() { return tabs; }, async remove(id) {
    if (id === 3) throw new Error('Already gone');
    removed.push(id);
  } });
  for (const selected of [[1], [5], [2, 2], [2, 4], [3, 9999]]) {
    assert.equal((await execute(plan.command, anchor, { ...plan, selected })).status, 'changed');
  }
  assert.deepEqual(removed, []);
  assert.deepEqual(await execute(plan.command, anchor, plan),
    { status: 'failed', selected: 2, removed: 1, failed: 1, stage: 'remove' });
  assert.deepEqual(removed, [2]);
});

test('review expires on navigation, pin, reorder, active change, new match or invalid state', async () => {
  for (const current of [
    tabs.map(t => t.id === 3 ? { ...t, url: 'http://example.org/' } : t),
    tabs.map(t => t.id === 3 ? { ...t, pinned: true } : t),
    tabs.map(t => ({ ...t, index: 4 - t.index })),
    tabs.map(t => ({ ...t, active: t.id === 4 })),
    tabs.concat(tab(6, 5, { url: 'https://example.org' })),
    tabs.filter(t => t.id !== 1), [null],
  ]) {
    const execute = createCommandExecutor({ get: lookup(current), async query() { return current; }, async remove() { assert.fail(); } });
    assert.equal((await execute(plan.command, anchor, plan)).status, 'changed');
  }
});

test('malformed or empty messages cannot authorize removals', () => {
  assert.ok(isConfirmation(plan));
  for (const input of [null, {}, { ...plan, includeActive: 'true' }, { ...plan, command: 'close-tabs' }, { ...plan, revision: null },
    ...[[], [1,1], ['1'], -1, null].map(selected => ({ ...plan, selected }))]) {
    assert.equal(isConfirmation(input), false);
  }
});

test('immediate cleanup protects both anchor and active, toolbar requires explicit opt-in', async () => {
  for (const command of ['ungrouped', 'audible'] as const) {
    const raw = [tab(1, 0), tab(2, 1), tab(3, 2), tab(4, 3, { pinned: true })]
      .map(t => ({ ...t, groupId: -1, audible: true, mutedInfo: { muted: false } }));
    const removed: number[] = [];
    const run = createCommandExecutor({ get: lookup(raw), async query() { return raw; }, async remove(id) { removed.push(id); } });
    await run(command, { id: 2, windowId: 7 });
    assert.deepEqual(removed, [3]);
    const request = { ...review(validateSnapshot(raw)!, command), selected: [1] };
    assert.equal((await run(command, anchor, request)).status, 'changed');
    assert.equal((await run(command, anchor, { ...request, includeActive: true })).status, 'completed');
    assert.deepEqual(removed, [3, 1]);
  }
});

test('pending requests stop a batch, stay reserved and cannot affect a later result', async () => {
  const raw = Array.from({ length: 8 }, (_, i) => tab(i + 1, i));
  const calls: number[] = [];
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  const run = createCommandExecutor({
    get: lookup(raw), async query() { return raw; },
    async remove(id) {
      calls.push(id);
      if (id === 2) return;
      if (id === 3) throw new Error('gone');
      if (id !== 8) await hold;
    },
  }, Date.now, 30);
  const result = await run('tabs-right', anchor);
  assert.deepEqual(result, { status: 'unresolved', selected: 7, removed: 1, failed: 1, pending: 4, stillOpen: 4, skipped: 1 });
  const current = review(validateSnapshot(raw)!, 'tabs-right');
  assert.equal((await run('tabs-right', anchor, { ...current, selected: [4] })).status, 'unresolved');
  assert.equal(calls.filter(id => id === 4).length, 1);
  assert.equal((await run('tabs-right', anchor, { ...current, selected: [8] })).status, 'completed');
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.removed, 1);
  assert.equal((await run('tabs-right', anchor, { ...current, selected: [4] })).status, 'completed');
});

test('queries and unresolved rechecks have deadlines too', async () => {
  let queries = 0;
  const run = createCommandExecutor({
    get: lookup([tab(2, 1)]),
    async query() { return ++queries === 2 ? [tab(1, 0), tab(2, 1)] : new Promise<never>(() => {}); },
    async remove() { await new Promise<never>(() => {}); },
  }, Date.now, 15);
  assert.equal((await run('tabs-right', anchor)).stage, 'query');
  const result = await run('tabs-right', anchor);
  assert.equal(result.status, 'unresolved');
  assert.equal(result.stillOpen, undefined);
  assert.equal((await run('tabs-right', anchor)).stage, 'query');
});

test('loading an unrelated pinned tab does not invalidate a confirmed cleanup', async () => {
  const raw = tabs.map(t => t.pinned ? { ...t, status: 'loading' } : t);
  const removed: number[] = [];
  const run = createCommandExecutor({ get: lookup(raw), async query() { return raw; },
    async remove(id) { removed.push(id); } });
  assert.equal((await run(plan.command, anchor, plan)).status, 'completed');
  assert.deepEqual(removed, plan.selected);
});

test('uncommitted pages cannot be selected or counted as surviving copies', () => {
  const stable = tab(1, 0, { url: 'https://example.org' });
  const copy = tab(2, 1, { url: stable.url! });
  for (const change of [{ url: '' }, { pendingUrl: 'https://elsewhere.invalid/secret' }, { status: 'loading' }]) {
    const loading = validateSnapshot([stable, { ...copy, ...change }])!;
    assert.deepEqual(review(loading, 'tabs-right').selected, []);
    assert.deepEqual(review(loading, 'all-duplicates').selected, []);
    assert.deepEqual(review(validateSnapshot([{ ...stable, ...change }, copy])!, 'all-duplicates').selected, []);
    assert.doesNotMatch(review(loading, 'tabs-right').revision, /secret/);
  }
});

test('recheck each queued tab and keep newly pinned, moved, active, regrouped or navigating tabs', async () => {
  const raw = Array.from({ length: 7 }, (_, i) => tab(i + 1, i, { url: 'https://example.org' }));
  for (const change of [{ pinned: true }, { windowId: 8 }, { active: true }, { groupId: 2 },
    { url: 'https://new.invalid' }, { pendingUrl: 'https://new.invalid' }, { status: 'loading' }]) {
    const closed: number[] = [];
    let changedAfterRemoval = false;
    const run = createCommandExecutor({
      async query() { return raw; },
      async get(id) {
        const current = raw[id - 1]!;
        if (id !== 7) return current;
        changedAfterRemoval = closed.length > 0;
        return { ...current, ...change };
      },
      async remove(id) { closed.push(id); },
    });
    const result = await run('tabs-right', anchor);
    assert.ok(changedAfterRemoval);
    assert.deepEqual(closed, [2, 3, 4, 5, 6]);
    assert.equal(result.skipped, 1);
  }
});

test('a stalled final tab lookup cannot dispatch a late removal', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const gate = deferred<unknown>();
    const closed: number[] = [];
    const run = createCommandExecutor({
      async query() { return [tab(1, 0), tab(2, 1)]; },
      get() { return gate.promise; },
      async remove(id) { closed.push(id); },
    }, Date.now, 20);
    assert.equal((await run('tabs-right', anchor)).skipped, 1);
    if (outcome === 'resolve') gate.resolve(tab(2, 1));
    else gate.reject(new Error('Tab disappeared'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(closed, []);
  }
});
