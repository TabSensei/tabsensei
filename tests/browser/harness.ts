import { demoPage } from '../../dev/fixtures/demo.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MENU_ITEMS } from '../../src/background/menus.ts';
import { chromium } from 'playwright';
import type { Worker } from 'playwright';

// Both the service worker and an extension page implement this API.
type ExtensionTarget = Pick<Worker, 'evaluate'>;

export async function launchExtension(directory: string, headed = false, options: { audio?: boolean; profile?: string } = {}) {
  const server = createServer((request, response) => {
    const title = (request.url ?? '/Fixture').slice(1).replace(/[^a-zA-Z0-9 -]/g, '');
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(demoPage(title));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const path = resolve(directory);
  const stable = process.env['TABSENSEI_STABLE'] === '1';
  let context;
  try {
    context = await chromium.launchPersistentContext(options.profile ?? '', {
      channel: 'chromium', headless: process.env['TABSENSEI_HEADED'] === '1' ? false : !headed,
      ...(process.env['TABSENSEI_CHROMIUM_PATH'] ? { executablePath: process.env['TABSENSEI_CHROMIUM_PATH'] } : {}),
      ignoreDefaultArgs: [...(options.audio ? ['--mute-audio'] : []), ...(stable ? ['--disable-extensions'] : [])],
      args: [options.audio ? '--disable-audio-output' : '--mute-audio',
        ...(stable ? ['--enable-unsafe-extension-debugging'] : [`--disable-extensions-except=${path}`, `--load-extension=${path}`])],
    });
  } catch (error) {
    server.close();
    throw error;
  }
  try {
  if (stable) {
    const session = await context.browser()!.newBrowserCDPSession();
    const installed = await session.send('Extensions.getExtensions');
    if (!installed.extensions.some(extension => extension.path === path)) await session.send('Extensions.loadUnpacked', { path });
    await session.detach();
  }
  const errors: string[] = [];
  context.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 25000 });
  // Verify every expected menu ID exists after asynchronous initialization.
  await eventually(async () => {
    await worker.evaluate(async items => {
      for (const item of items) await chrome.contextMenus.update(item.id, { type: item.type ?? 'normal', ...(item.title === undefined ? {} : { title: item.title }) });
    }, MENU_ITEMS);
  });
  return {
    context, worker, base, errors,
    async close() { await context.close(); await new Promise<void>(resolve => server.close(() => resolve())); },
  };
  } catch (error) {
    await context.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    throw error;
  }
}

export async function bounded<T>(work: Promise<T>, timeout: number, operation = 'browser operation'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${timeout} ms during ${operation}`)), timeout);
  })]); } finally { if (timer) clearTimeout(timer); }
}

export async function eventually(check: () => Promise<void>, timeout = 10000, operation = 'browser condition') {
  const deadline = Date.now() + timeout;
  for (;;) {
    try { await bounded(check(), Math.max(1, deadline - Date.now()), operation); return; }
    catch (error) {
      // Keep the last assertion instead of starting a 1 ms check after the deadline.
      if (Date.now() + 100 >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

// tabs.create resolves before navigation commits. A later commit can reset a
// badge or make a previewed URL ineligible when the selection is refreshed.
export async function waitForLoadedTabs(target: ExtensionTarget, windowId: number) {
  await eventually(async () => {
    const tabs = await target.evaluate(id => chrome.tabs.query({ windowId: id }), windowId);
    assert.ok(tabs.length > 0);
    assert.deepEqual(tabs.filter(t => !t.url || t.pendingUrl || t.status !== 'complete').map(t => t.id), [],
      'Waiting for fixture tabs to finish navigating');
  });
}

export async function fixture(worker: Worker, base: string) {
  const state = await worker.evaluate(async base => {
    const initial = await chrome.tabs.query({ currentWindow: true });
    const first = initial[0];
    if (first?.id === undefined) throw new Error('Missing initial fixture tab');
    const windowId = first.windowId;
    const pin = await chrome.tabs.update(first.id, { pinned: true, url: `${base}/PIN-keep` });
    const left = await chrome.tabs.create({ windowId, url: `${base}/LEFT-keep`, active: false });
    const clicked = await chrome.tabs.create({ windowId, url: `${base}/CLICKED-keep`, active: true });
    const right1 = await chrome.tabs.create({ windowId, url: `${base}/RIGHT-one-close`, active: false });
    const right2 = await chrome.tabs.create({ windowId, url: `${base}/RIGHT-two-close`, active: false });
    const other = await chrome.windows.create({ url: `${base}/OTHER-window-keep`, focused: false });
    if (!pin || !other) throw new Error('Could not create fixture windows/tabs');
    await chrome.windows.update(windowId, { focused: true });
    return { windowId, pin: pin.id!, left: left.id!, clicked: clicked.id!, right1: right1.id!, right2: right2.id!, otherWindow: other.id! };
  }, base);
  await waitForLoadedTabs(worker, state.windowId);
  return state;
}

export async function tabIds(target: ExtensionTarget, windowId: number): Promise<number[]> {
  return target.evaluate(async windowId => (await chrome.tabs.query({ windowId })).map(tab => tab.id!), windowId);
}

// Test-only evaluation of the actual emitted bundle. Capture its listeners outside
// the distribution; all tab query/removal calls go to the real browser APIs.
export async function invokeBundle(target: ExtensionTarget, directory: string, command: string, clickedId?: number) {
  const source = await readFile(`${directory}/background.js`, 'utf8');
  return target.evaluate(async ({ source, command, clickedId }) => {
    type Click = (info: { menuItemId: string }, tab?: chrome.tabs.Tab) => void | Promise<void>;
    let click: Click | undefined;
    let queried = false;
    const api = {
      tabs: {
        onUpdated: chrome.tabs.onUpdated,
        onDetached: chrome.tabs.onDetached,
        get: (id: number) => chrome.tabs.get(id),
        query: async (query: chrome.tabs.QueryInfo) => { queried = true; return chrome.tabs.query(query); },
        remove: (id: number) => chrome.tabs.remove(id),
      },
      contextMenus: { create: (_properties: unknown, callback: () => void) => callback(), update: async () => {}, removeAll: async () => {}, onClicked: { addListener: (listener: Click) => { click = listener; } } },
      runtime: { ...chrome.runtime, getManifest: () => chrome.runtime.getManifest(), onMessage: { addListener() {} }, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
      action: chrome.action, storage: chrome.storage,
      alarms: { create: chrome.alarms.create.bind(chrome.alarms), onAlarm: { addListener() {} } },
      windows: { get: chrome.windows.get.bind(chrome.windows), onRemoved: { addListener() {} } },
    };
    new Function('chrome', source)(api);
    if (!click) throw new Error('Bundle did not register its click listener');
    const tab = clickedId === undefined ? undefined : await chrome.tabs.get(clickedId);
    await click({ menuItemId: command }, tab);
    return { queried };
  }, { source, command, clickedId });
}
