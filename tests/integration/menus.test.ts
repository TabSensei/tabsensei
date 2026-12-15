import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromeMenuApi, createMenuManager, MENU_ITEMS } from '../../src/background/menus.ts';
import { COMMANDS, COMMAND_GROUPS } from '../../src/core/commands.ts';
import type { MenuApi, MenuItem } from '../../src/background/menus.ts';

function fakeMenus(restored = false) {
  const items = new Map<string, MenuItem>(restored ? MENU_ITEMS.map(item => [item.id, item]) : []);
  const events: string[] = [];
  const failures = new Map<string, number>();
  let concurrent = 0; let maxConcurrent = 0;
  async function visit(method: string, id = '') {
    const event = `${method}:${id}`; events.push(event);
    concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
    await new Promise(resolve => setImmediate(resolve)); concurrent--;
    const times = failures.get(event) ?? 0;
    if (times > 0) { failures.set(event, times - 1); throw new Error('Synthetic asynchronous API failure'); }
  }
  const api: MenuApi = {
    async removeAll() { await visit('removeAll'); items.clear(); },
    async update(item) {
      await visit('update', item.id);
      if (!items.has(item.id)) throw new Error('Missing');
      // Chrome reparents an updated child to the end of its sibling list,
      // even when the parent ID is unchanged (also checked in the native UI).
      if (item.parentId !== undefined) items.delete(item.id);
      items.set(item.id, item);
    },
    async create(item) {
      await visit('create', item.id);
      if (items.has(item.id)) throw new Error('Duplicate');
      if (item.parentId !== undefined && !items.has(item.parentId)) throw new Error('Parent missing');
      items.set(item.id, item);
    },
  };
  return { api, items, events, failures, maxConcurrent: () => maxConcurrent };
}

test('catalog has 14 executable commands, stable parents and exactly three inactivity children', () => {
  assert.equal(MENU_ITEMS.length, 20);
  assert.equal(MENU_ITEMS.find(item => item.id === 'not-viewed')?.title, 'Close Tabs Last Activated');
  assert.equal(new Set(MENU_ITEMS.map(item => item.id)).size, 20);
  assert.deepEqual(MENU_ITEMS.filter(item => item.parentId === 'not-viewed').map(item => item.title), ['Over 1 Hour Ago', 'Over 24 Hours Ago', 'Over 7 Days Ago']);
  const ids = COMMANDS.map(command => command.id);
  assert.equal(new Set(ids).size, 14);
  assert.deepEqual(COMMAND_GROUPS.flatMap(g => g.commands.map(c => c.id)), ids);
  assert.deepEqual(MENU_ITEMS.filter(item => COMMANDS.some(c => c.id === item.id)).map(item => item.id), ids);
  for (const item of MENU_ITEMS.filter(item => item.parentId === 'close-tabs' && !item.type))
    assert.match(item.title!, /^Close /);
  const seen = new Set<string>();
  for (const item of MENU_ITEMS) { if (item.parentId) assert.ok(seen.has(item.parentId)); seen.add(item.id); }
});

test('ordinary wake/startup preserves restored menus without creating or clearing', async () => {
  const fake = fakeMenus(true); const manager = createMenuManager(fake.api);
  fake.items.set('close-tabs', { id: 'close-tabs', title: 'Previous menu title' });
  await manager.ensure(); await manager.ensure();
  assert.equal(fake.items.get('close-tabs')?.title, 'Tab Cleanup');
  assert.ok(fake.events.every(event => event.startsWith('update:')));
  assert.deepEqual([...fake.items.keys()], MENU_ITEMS.map(item => item.id));
});

test('missing menus recover parents before children; missing child repairs in place', async () => {
  const fake = fakeMenus(); const manager = createMenuManager(fake.api);
  await manager.ensure();
  assert.deepEqual([...fake.items.keys()], MENU_ITEMS.map(item => item.id));
  fake.events.length = 0; fake.items.delete('not-viewed-day');
  await manager.ensure();
  assert.deepEqual(fake.events.filter(event => !event.startsWith('update:')), ['create:not-viewed-day']);
});

test('install/update removes obsolete menus and serializes with wake/startup requests', async () => {
  const fake = fakeMenus(true); fake.items.set('obsolete', { id: 'obsolete', title: 'Old command' });
  const manager = createMenuManager(fake.api);
  await Promise.all([manager.ensure(true), manager.ensure(), manager.ensure(true)]);
  assert.equal(fake.maxConcurrent(), 1);
  assert.equal(fake.items.has('obsolete'), false);
  assert.equal(fake.events.filter(event => event === 'removeAll:').length, 2);
  assert.deepEqual([...fake.items.keys()], MENU_ITEMS.map(item => item.id));
});

test('failed asynchronous removal/creation does not poison later menu recovery', async () => {
  for (const event of ['removeAll:', 'create:close-tabs', 'create:not-viewed', 'create:tabs-right']) {
    const fake = fakeMenus(); fake.failures.set(event, 1); const manager = createMenuManager(fake.api);
    await assert.rejects(manager.ensure(true));
    await manager.ensure();
    assert.deepEqual([...fake.items.keys()], MENU_ITEMS.map(item => item.id));
  }
});

test('transient update failure cannot wipe restored menus or create duplicates', async () => {
  const fake = fakeMenus(true); fake.failures.set('update:tabs-right', 1);
  const manager = createMenuManager(fake.api);
  await manager.ensure();
  assert.equal(fake.events.filter(event => event === 'update:tabs-right').length, 2);
  assert.equal(fake.items.size, 20);
  assert.ok(!fake.events.includes('removeAll:'));
  await manager.ensure();
});

test('Chrome create adapter waits for callback and consumes runtime.lastError', async () => {
  const original = globalThis.chrome;
  const runtime: { lastError?: { message: string } } = {};
  globalThis.chrome = { runtime, contextMenus: { create(_item: unknown, callback: () => void) {
    setImmediate(() => { runtime.lastError = { message: 'private detail' }; callback(); delete runtime.lastError; });
  } } } as unknown as typeof chrome;
  try { await assert.rejects(chromeMenuApi().create(MENU_ITEMS[0]!), /Menu creation failed/); }
  finally { globalThis.chrome = original; }
});


test('native separators have stable IDs and group commands in the approved order', async () => {
  const order = [
    'tabs-left', 'tabs-right', 'other-tabs', 'separator-position',
    'duplicates-page', 'all-duplicates', 'separator-matching', 'same-host', 'same-domain', 'separator-website',
    'same-group', 'ungrouped', 'separator-groups', 'not-viewed',
    'discarded', 'audible',
  ];
  assert.deepEqual(MENU_ITEMS.filter(item => item.parentId === 'close-tabs').map(item => item.id), order);
  assert.deepEqual(MENU_ITEMS.filter(item => item.type === 'separator').map(item => item.id),
    ['separator-position', 'separator-matching', 'separator-website', 'separator-groups']);
  assert.ok(MENU_ITEMS.filter(item => item.type === 'separator').every(item => item.title === undefined));
  const fake = fakeMenus(true); const manager = createMenuManager(fake.api);
  await manager.ensure();
  assert.deepEqual([...fake.items.values()].filter(item => item.parentId === 'close-tabs').map(item => item.id), order);
  fake.items.delete('separator-matching'); await manager.ensure();
  assert.deepEqual(fake.items.get('separator-matching'), { id: 'separator-matching', type: 'separator', parentId: 'close-tabs' });
  assert.deepEqual([...fake.items.values()].filter(item => item.parentId === 'close-tabs').map(item => item.id), order);
  assert.deepEqual([...fake.items.values()].filter(item => item.parentId === 'not-viewed').map(item => item.id), ['not-viewed-hour', 'not-viewed-day', 'not-viewed-week']);
  assert.ok(!fake.events.includes('removeAll:'));
});


test('restoration between failed update and duplicate create repairs all 20 entries in one pass', async () => {
  const fake = fakeMenus();
  const create = fake.api.create;
  fake.api.create = async item => {
    if (item.id === 'tabs-right') fake.items.set(item.id, { ...item, title: 'Stale restored title' });
    await create(item);
  };
  await createMenuManager(fake.api).ensure();
  assert.equal(fake.items.size, 20);
  assert.deepEqual([...fake.items.values()], MENU_ITEMS);
  assert.deepEqual(fake.events.filter(event => event.endsWith(':tabs-right')),
    ['update:tabs-right', 'create:tabs-right', 'update:tabs-right']);
  assert.ok(fake.events.includes('create:audible'), 'Reconciliation continued through the last entry');
  assert.ok(!fake.events.includes('removeAll:'));
});

test('genuine create and retry-update failures reject, without poisoning the next pass', async () => {
  const fake = fakeMenus(); fake.failures.set('create:tabs-right', 1);
  const manager = createMenuManager(fake.api);
  await assert.rejects(manager.ensure(), /Missing/);
  await manager.ensure();
  assert.deepEqual([...fake.items.values()], MENU_ITEMS);
});

test('Chrome adapter applies page contexts and root URL restrictions identically on create/update', async () => {
  const original = globalThis.chrome;
  const created: Record<string, unknown>[] = []; const updated: Record<string, unknown>[] = [];
  globalThis.chrome = { runtime: {}, contextMenus: {
    create(item: Record<string, unknown>, callback: () => void) { created.push(item); callback(); },
    async update(id: string, item: Record<string, unknown>) { updated.push({ id, ...item }); },
  } } as unknown as typeof chrome;
  try {
    const api = chromeMenuApi();
    for (const item of MENU_ITEMS) { await api.create(item); await api.update(item); }
    assert.deepEqual(created, updated);
    assert.deepEqual(created[0]?.['documentUrlPatterns'], ['http://*/*', 'https://*/*', 'file:///*']);
    assert.ok(created.every(item => JSON.stringify(item['contexts']) === '["page"]'));
    assert.ok(created.slice(1).every(item => item['documentUrlPatterns'] === undefined));
  } finally { globalThis.chrome = original; }
});
