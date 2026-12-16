import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecovery, RECOVERY_MS, type RecoveryApi } from '../../src/background/recovery.ts';
import { createCommandExecutor } from '../../src/background/execute-command.ts';
import { tab } from '../fixtures.ts';

function fixture() {
  const state = { now: 100, window: true, data: undefined as unknown, alarm: 0 };
  const opened: number[] = [];
  const api: RecoveryApi = {
    async read() { return state.data; },
    async write(data) { state.data = structuredClone(data); },
    async remove() { state.data = undefined; },
    async schedule(when) { state.alarm = when; },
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
    async query() { return tabs; },
    async remove(id) {
      if (id === 3) throw new Error('failed');
      if (id === 4) return new Promise<void>(() => {});
      if (id === 2) await new Promise(resolve => setImmediate(resolve));
    },
  }, now, 40, recovery);
  const result = await run('tabs-right');
  assert.equal(result.status, 'unresolved');
  assert.equal(result.failed, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.removed, 2);
  assert.equal(state.alarm, now() + RECOVERY_MS);
  assert.deepEqual(result.recovery, { count: 2, windowId: 7, expiresAt: state.alarm });
  assert.deepEqual(state.data, { windowId: 7, expiresAt: state.alarm,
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
  const run = createCommandExecutor({ async query() { return [web(0), web(1)]; }, async remove() {} }, now, 5000, recovery);
  const batch = (await run('tabs-right')).recovery!;
  const restore = run.reopen(batch);
  assert.equal((await run.reopen(batch)).status, 'busy');
  assert.equal((await run('tabs-right')).status, 'busy');
  assert.equal((await restore).reopened, 1);
  assert.equal((await run.reopen(batch)).status, 'expired');
  const next = (await run('tabs-right')).recovery!;
  state.window = false;
  assert.equal((await run.reopen(next)).status, 'closed');
  assert.equal(state.data, undefined);
  assert.deepEqual(opened, [1]);
});

test('failures in storage or alarm scheduling leave cleanup counts intact and never save unbounded URLs', async () => {
  for (const method of ['schedule', 'write'] as const) {
    const { api, recovery, now, state } = fixture();
    api[method] = async () => { throw new Error('unavailable'); };
    const run = createCommandExecutor({ async query() { return [web(0), web(1)]; }, async remove() {} }, now, 5000, recovery);
    assert.deepEqual(await run('tabs-right'), { status: 'completed', selected: 1, removed: 1, failed: 0 });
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
