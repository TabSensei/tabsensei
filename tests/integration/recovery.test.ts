import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecovery, RECOVERY_MS, type RecoveryApi } from '../../src/background/recovery.ts';
import { createCommandExecutor } from '../../src/background/execute-command.ts';
import { tab, lookup, deferred } from '../fixtures.ts';

function fixture() {
  const state = { now: 100, window: true, data: undefined as unknown, alarm: 0 };
  const opened: number[] = [];
  const api: RecoveryApi = {
    async read() { return state.data; },
    async write(data) { state.data = structuredClone(data); },
    async remove() { state.data = undefined; },
    async schedule(when) { state.alarm = when; },
    async cancelAlarm() { state.alarm = 0; },
    async normalWindow(id) { return state.window && id === 7; },
    async open(id, page) { assert.equal(id, 7); opened.push(page.index); },
  };
  const now = () => state.now;
  const recovery = createRecovery(api, now);
  return { state, opened, api, now, recovery };
}
const web = (index: number, url = 'https://example.org/path?q=1#frag') =>
  tab(index + 1, index, { url, incognito: false });

test('partial cleanup retains only confirmed web pages in strip order and no extra metadata', async () => {
  const { state, recovery, now } = fixture();
  const tabs = [web(0), web(1), web(2), web(3), web(4)];
  const run = createCommandExecutor({
    get: lookup(tabs), async query() { return tabs; },
    async remove(id) {
      if (id === 3) throw new Error('failed');
      if (id === 4) return new Promise<void>(() => {});
      if (id === 2) await new Promise(resolve => setImmediate(resolve));
    },
  }, now, 40, recovery);
  const result = await run('tabs-right', { id: 1, windowId: 7 });
  assert.equal(result.status, 'unresolved');
  assert.equal(result.failed, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.removed, 2);
  assert.equal(state.alarm, now() + RECOVERY_MS);
  const batchId = result.recovery!.batchId;
  assert.match(batchId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(result.recovery, { batchId, count: 2, windowId: 7, expiresAt: state.alarm });
  assert.deepEqual(state.data, { batchId, windowId: 7, expiresAt: state.alarm,
    pages: [1, 4].map(index => ({ index, url: web(index).url })) });
  assert.ok(!JSON.stringify(result).includes('example.org'));
});

test('excludes private, unknown, non-web and credentialed addresses even after a successful cleanup', async () => {
  const { recovery, state } = fixture();
  const urls = ['file:///tmp/private', 'chrome://extensions/', 'data:text/html,hello', 'javascript:alert(1)',
    'about:blank', 'not-a-url', 'https://username@example.com', 'http://:pass@example.com', 'blob:https://example.org/x'];
  assert.equal(await recovery.record(7, urls.map((url, i) => web(i, url))), undefined);
  assert.equal(await recovery.record(7, [tab(1, 0, { url: 'https://example.org' })]), undefined);
  assert.equal(await recovery.record(7, [{ ...web(2), incognito: true }]), undefined);
  assert.equal(await recovery.record(7, [{ ...web(2), windowId: 8 }]), undefined);
  assert.equal(state.data, undefined);
  state.window = false;
  assert.equal(await recovery.record(7, [web(1)]), undefined);
  assert.equal(state.data, undefined);
});

test('fresh batch replaces old batch, ignores stale requests and alarms, expires even with a sleeping worker', async () => {
  const { recovery, state, opened, api, now } = fixture();
  const first = (await recovery.record(7, [web(1)]))!;
  state.now += 1234;
  const second = (await recovery.record(7, [web(2)]))!;
  const woke = createRecovery(api, now);
  assert.equal(await woke.inspect(9), undefined);
  assert.equal((await woke.reopen({ ...second, windowId: 9 })).status, 'expired');
  assert.equal((await woke.reopen(first)).status, 'expired');
  state.now = first.expiresAt;
  await woke.discard();
  await woke.discard(9);
  assert.deepEqual(await woke.inspect(7), second);
  state.now = second.expiresAt;
  assert.equal((await woke.reopen(second)).status, 'expired');
  assert.equal(state.data, undefined);
  assert.deepEqual(opened, []);
});

test('does not replay successful entries on a partial retry or extend the original deadline', async () => {
  const { recovery, state, opened, api } = fixture();
  const batch = (await recovery.record(7, [web(1), web(2), web(3)]))!;
  const open = api.open;
  api.open = async (id, page) => {
    if (page.index === 2) throw new Error('failed');
    await open(id, page);
  };
  const partial = await recovery.reopen(batch);
  assert.equal(partial.reopened, 2);
  assert.deepEqual(partial.retry, { ...batch, count: 1 });
  assert.equal((await recovery.reopen(batch)).status, 'expired');
  api.open = open;
  assert.equal((await recovery.reopen(partial.retry!)).reopened, 1);
  assert.deepEqual(opened, [1, 3, 2]);
  assert.equal(state.data, undefined);
});

test('reopen and cleanup share a lock, reject double clicks and never restore a closed window elsewhere', async () => {
  const { recovery, state, opened, now } = fixture();
  const run = createCommandExecutor({ get: lookup([web(0), web(1)]), async query() { return [web(0), web(1)]; }, async remove() {} }, now, 5000, recovery);
  const batch = (await run('tabs-right', { id: 1, windowId: 7 })).recovery!;
  const restore = run.reopen(batch);
  assert.equal((await run.reopen(batch)).status, 'busy');
  assert.equal((await run('tabs-right', { id: 1, windowId: 7 })).status, 'busy');
  assert.equal((await restore).reopened, 1);
  assert.equal((await run.reopen(batch)).status, 'expired');
  const next = (await run('tabs-right', { id: 1, windowId: 7 })).recovery!;
  state.window = false;
  assert.equal((await run.reopen(next)).status, 'closed');
  assert.equal(state.data, undefined);
  assert.deepEqual(opened, [1]);
});

test('failures in storage or alarm scheduling leave cleanup counts intact and never save unbounded URLs', async () => {
  for (const method of ['schedule', 'write'] as const) {
    const { api, recovery, now, state } = fixture();
    api[method] = async () => { throw new Error('unavailable'); };
    const run = createCommandExecutor({ get: lookup([web(0), web(1)]), async query() { return [web(0), web(1)]; }, async remove() {} }, now, 5000, recovery);
    assert.deepEqual(await run('tabs-right', { id: 1, windowId: 7 }), { status: 'completed', selected: 1, removed: 1, failed: 0 });
    assert.equal(state.data, undefined);
  }
});

test('closing the source window or encountering malformed stored data clears the batch', async () => {
  const { state, recovery, opened } = fixture();
  const batch = (await recovery.record(7, [web(1)]))!;
  await recovery.discard(7);
  assert.equal(state.data, undefined);
  state.data = { ...batch, pages: [{ url: 'chrome://settings', index: 0 }] };
  assert.equal((await recovery.reopen(batch)).status, 'expired');
  assert.equal(state.data, undefined);
  assert.deepEqual(opened, []);
});

test('an early alarm reschedules deletion or removes the data if scheduling fails', async () => {
  const { state, recovery, api } = fixture();
  const batch = (await recovery.record(7, [web(1)]))!;
  state.now = batch.expiresAt - 1;
  state.alarm = 0;
  await recovery.discard();
  assert.equal(state.alarm, batch.expiresAt);
  assert.deepEqual(await recovery.inspect(7), batch);
  api.schedule = async () => { throw new Error('failed'); };
  await recovery.discard();
  assert.equal(state.data, undefined);
});

test('a backward clock jump that extends recovery past five minutes deletes the batch', async () => {
  const { recovery, state } = fixture();
  await recovery.record(7, [web(1)]);
  state.now -= 60 * 60 * 1000;
  await recovery.discard();
  assert.equal(state.data, undefined);
});

test('a restore accepted before the deadline finishes even after the deadline', async () => {
  const { state, recovery, api, opened } = fixture();
  const batch = (await recovery.record(7, [web(1), web(2), web(3)]))!;
  state.now = batch.expiresAt - 1;
  const open = api.open;
  api.open = async (id, page) => { await open(id, page); state.now++; };
  assert.deepEqual(await recovery.reopen(batch), { status: 'finished', reopened: 3 });
  assert.deepEqual(opened, [1, 2, 3]);
  assert.equal((await recovery.reopen(batch)).status, 'expired');
});

test('a late-only confirmation cannot overwrite an earlier recoverable batch', async () => {
  const { recovery, state, opened } = fixture();
  const original = (await recovery.record(7, [web(1), web(2)]))!;
  state.now++;
  const late = deferred<void>();
  await recovery.record(7, [], [{ tab: web(3), removal: late.promise }]);
  late.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await recovery.inspect(7), original);
  await recovery.reopen(original);
  assert.deepEqual(opened, [1, 2]);
});

test('late confirmations preserve order and deadline, never resurrect or replace another batch', async () => {
  for (const change of ['append', 'replaced', 'claimed', 'expired', 'closed', 'dismissed']) {
    const { state, recovery, opened } = fixture();
    const late = deferred<void>();
    const batch = (await recovery.record(7, [web(2)], [{ tab: web(1), removal: late.promise }]))!;
    state.now += 10;
    if (change === 'replaced') await recovery.record(7, [web(3)]);
    if (change === 'claimed') await recovery.reopen(batch);
    if (change === 'closed') await recovery.discard(7);
    if (change === 'expired') state.now = batch.expiresAt;
    if (change === 'dismissed') late.reject(new Error('rejected'));
    else late.resolve();
    await new Promise(resolve => setImmediate(resolve));
    const offer = await recovery.inspect(7);
    if (change === 'append') assert.deepEqual(offer, { ...batch, count: 2 });
    if (offer) await recovery.reopen(offer);
    assert.deepEqual(opened, change === 'append' ? [1, 2] : change === 'replaced' ? [3] :
      change === 'claimed' || change === 'dismissed' ? [2] : [], change);
  }
});

test('forget targets the displayed cleanup even across restarts and identical counts and deadlines', async () => {
  const { recovery, state, opened, api, now } = fixture();
  const first = (await recovery.record(7, [web(1)]))!;
  const second = (await recovery.record(7, [web(2)]))!;
  const woke = createRecovery(api, now);
  assert.notEqual(first.batchId, second.batchId);
  assert.equal(await woke.forget(first), 'expired');
  assert.equal(await woke.forget({ ...second, windowId: 8 }), 'expired');
  assert.equal((await woke.reopen(first)).status, 'expired');
  assert.deepEqual(await woke.inspect(7), second);
  assert.equal(state.alarm, second.expiresAt);
  const clearing = woke.forget(second);
  const reopening = woke.reopen(second);
  assert.equal(await clearing, 'forgotten');
  assert.equal((await reopening).status, 'expired');
  assert.equal(await woke.forget(second), 'expired');
  assert.equal(state.data, undefined);
  assert.equal(state.alarm, 0);
  assert.deepEqual(opened, []);
});

test('forget clears late additions and prevents outstanding closes from recreating the batch', async () => {
  const { recovery, state } = fixture();
  const before = deferred<void>(), after = deferred<void>();
  const batch = (await recovery.record(7, [web(1)], [
    { tab: web(2), removal: before.promise }, { tab: web(3), removal: after.promise },
  ]))!;
  before.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await recovery.inspect(7))?.count, 2);
  assert.equal(await recovery.forget(batch), 'forgotten');
  after.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.data, undefined);
  assert.equal(await recovery.inspect(7), undefined);
});

test('forget reports failed deletion and can clear a partial retry even if alarm cancellation fails', async () => {
  const { recovery, api, state } = fixture();
  const batch = (await recovery.record(7, [web(1), web(2)]))!;
  api.open = async (_, page) => { if (page.index === 2) throw new Error('failed'); };
  const retry = (await recovery.reopen(batch)).retry!;
  const remove = api.remove;
  api.remove = async () => { throw new Error('unavailable'); };
  await assert.rejects(recovery.forget(retry), /unavailable/);
  assert.deepEqual(await recovery.inspect(7), retry);
  api.remove = remove;
  api.cancelAlarm = async () => { throw new Error('alarm already fired'); };
  assert.equal(await recovery.forget(retry), 'forgotten');
  assert.equal(state.data, undefined);
});
