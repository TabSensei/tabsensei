import { releasePath } from './package.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { launchExtension } from '../tests/browser/harness.ts';

const output = 'output/playwright/steps-8-9';
await mkdir(output, { recursive: true });
const browser = await launchExtension('release/extracted');
try {
  const extensionId = new URL(browser.worker.url()).host;
  const page = await browser.context.newPage();
  const captures: unknown[] = [];
  await browser.context.setOffline(true);
  for (const capture of [
    { name: 'help-light', page: 'help', width: 1280, height: 900, colorScheme: 'light' as const },
    { name: 'help-dark', page: 'help', width: 1280, height: 900, colorScheme: 'dark' as const },
    { name: 'help-narrow', page: 'help', width: 360, height: 800, colorScheme: 'light' as const },
    { name: 'privacy-light', page: 'privacy', width: 1280, height: 900, colorScheme: 'light' as const },
  ]) {
    await page.setViewportSize({ width: capture.width, height: capture.height });
    await page.emulateMedia({ colorScheme: capture.colorScheme });
    await page.goto(`chrome-extension://${extensionId}/ui/${capture.page}.html`);
    await page.locator('.brand img').evaluate((image: HTMLImageElement) => image.decode());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const path = `${output}/${capture.name}.png`;
    const bytes = await page.screenshot({ path, fullPage: true });
    captures.push({ ...capture, path, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  assert.deepEqual(browser.errors, []);
  const zipHash = createHash('sha256').update(await readFile(await releasePath())).digest('hex');
  await writeFile(`${output}/manifest.json`, JSON.stringify({
    capturedAt: new Date().toISOString(), browser: browser.context.browser()?.version(),
    source: 'Fresh screenshots of the current ZIP-extracted extension; no historical images or compositing.',
    zipSha256: zipHash, captures,
  }, null, 2));
  console.log(`Saved four fresh offline interface captures to ${output}`);
} finally { await browser.close(); }
