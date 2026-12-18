import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSync } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { tab } from '../fixtures.ts';

const source = buildSync({ entryPoints: ['src/background/index.ts'], bundle: true, write: false, format: 'iife', platform: 'browser' }).outputFiles[0]!.text;
type Listener = (...args: unknown[]) => unknown;

function backend() {
  const menuIds = new Set<string>(); const calls: string[] = []; const logs: unknown[] = [];
  const createdTabs: unknown[] = [];
  const runtime: { lastError?: { message: string }; getURL: (path: string) => string } = { getURL: path => `chrome-extension://fixture/${path}` };
  return { menuIds, calls, logs, createdTabs, runtime,
    contextMenus: {
      async removeAll() { calls.push('removeAll'); menuIds.clear(); },
      async update(id: string) { calls.push(`update:${id}`); if (!menuIds.has(id)) throw new Error('Missing'); },
      create(item: { id: string; parentId?: string }, callback: () => void) {
        calls.push(`create:${item.id}`);
        assert.ok(!item.parentId || menuIds.has(item.parentId));
        assert.ok(!menuIds.has(item.id)); menuIds.add(item.id); queueMicrotask(callback);
      },
    },
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      onDetached: { addListener() {}, removeListener() {} },
      async get(id: number) { return (await this.query()).find(t => t.id === id); },
      async query() { return [tab(1, 0), { ...tab(2, 1), url: 'https://secret.invalid/private', title: 'PRIVATE TITLE' }]; },
      async remove() { throw new Error('https://secret.invalid/private PRIVATE TITLE'); },
      async create(properties: unknown) { createdTabs.push(properties); },
    },
  };
}
function wake(api: ReturnType<typeof backend>) {
  const listeners = new Map<string, Listener>();
  const event = (name: string) => ({ addListener: (listener: Listener) => listeners.set(name, listener) });
  runInNewContext(source, {
    setTimeout, clearTimeout,
    console: { info: (...args: unknown[]) => api.logs.push(args), error: (...args: unknown[]) => api.logs.push(args) },
    chrome: {
      runtime: { ...api.runtime, getManifest: () => ({ action: { default_title: "TabSensei" } }), onMessage: event('confirm'), onInstalled: event('installed'), onStartup: event('startup') },
      contextMenus: { ...api.contextMenus, onClicked: event('click') },
      alarms: { onAlarm: event('alarm') }, windows: { onRemoved: event('removed') },
      storage: { session: { async get() { return {}; } } },
      tabs: api.tabs, action: { async setTitle(data: unknown) { api.logs.push(data); }, async setBadgeText(data: unknown) { api.logs.push(data); } },
    },
  });
  assert.deepEqual([...listeners.keys()], ['installed', 'startup', 'alarm', 'removed', 'click', 'confirm']);
  return listeners;
}

test('bundled worker registers synchronously, repairs wake, resets install/update, preserves startup menus', async () => {
  const api = backend(); const first = wake(api);
  assert.equal(api.calls.length, 0, 'No asynchronous menu work preceded synchronous listener registration');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.menuIds.size, 20);
  for (const reason of ['install', 'update']) await first.get('installed')!({ reason });
  assert.equal(api.calls.filter(call => call === 'removeAll').length, 2);
  const creations = api.calls.filter(call => call.startsWith('create')).length;
  await first.get('installed')!({ reason: 'chrome_update' });
  await first.get('startup')!();
  wake(api); await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.calls.filter(call => call.startsWith('create')).length, creations);
  assert.equal(api.calls.filter(call => call === 'removeAll').length, 2);
});

test('bundled worker logs useful failure counts without titles/URLs and does not register a help-tab click handler', async () => {
  const api = backend(); const listeners = wake(api);
  await listeners.get('click')!({ menuItemId: 'tabs-right', pageUrl: 'https://secret.invalid/private' }, { id: 1, windowId: 7 });
  const serialized = JSON.stringify(api.logs);
  assert.match(serialized, /Could not complete cleanup/);
  assert.match(serialized, /"selected":1/); assert.match(serialized, /"failed":1/);
  assert.match(serialized, /"stage":"remove"/); assert.doesNotMatch(serialized, /secret\.invalid|PRIVATE TITLE/);
  assert.equal(listeners.has('help'), false);
  assert.deepEqual(api.createdTabs, []);
});

test('native feedback distinguishes an empty match, conflict, partial result and success', async () => {
  const { feedback } = await import('../../src/background/feedback.ts');
  const base = { selected: 0, failed: 0, removed: 0 };
  assert.deepEqual(feedback({ ...base, status: 'noop' }), ['0', 'No matching tabs to close']);
  assert.equal(feedback({ ...base, status: 'busy' })[0], '…');
  assert.equal(feedback({ ...base, status: 'unresolved', selected: 1, pending: 1 })[0], '!');
  assert.deepEqual(feedback({ ...base, status: 'completed', selected: 2, removed: 2 }), ['−2', 'Closed 2 tabs']);
});

test('worker rejects malformed recovery requests, non-popup senders and cross-window requests', () => {
  const api = backend();
  const listener = wake(api).get('confirm')!;
  const popup = { url: api.runtime.getURL('ui/popup.html'), tab: { windowId: 7, incognito: false } };
  const reopen = { type: 'reopen', batchId: crypto.randomUUID(), windowId: 7, count: 1, expiresAt: Date.now() + 100 };
  const forget = { ...reopen, type: 'forget' };
  for (const request of [null, { ...forget, batchId: '' }, { ...forget, windowId: 8 }, { ...forget, count: 0 },
    { ...forget, expiresAt: null }, {}, { ...reopen, type: 'restore' }, { ...reopen, windowId: 8 },
    { ...reopen, count: 0 }, { ...reopen, expiresAt: 'never' }, { type: 'inspect', windowId: -1 }]) {
    assert.equal(listener(request, popup, assert.fail), false);
  }
  assert.equal(listener(forget, { ...popup, tab: { windowId: 7, incognito: true } }, assert.fail), false);
  assert.equal(listener(forget, { ...popup, url: api.runtime.getURL('ui/help.html') }, assert.fail), false);
  assert.equal(listener(reopen, { ...popup, id: 'other' }, assert.fail), false);
  assert.equal(listener(reopen, { ...popup, url: api.runtime.getURL('ui/help.html') }, assert.fail), false);
  assert.equal(listener(reopen, { ...popup, tab: { windowId: 7, incognito: true } }, assert.fail), false);
  assert.deepEqual(api.createdTabs, []);
});
