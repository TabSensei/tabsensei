import { chromium } from 'playwright';
import { resolve } from 'node:path';
const extension = resolve('dist');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  console.log({ browser: context.browser()?.version(), manifest: await worker.evaluate(() => chrome.runtime.getManifest()) });
} finally { await context.close(); }
