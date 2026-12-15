import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { test } from 'node:test';

// Exercise the real watcher in an isolated copy, never mutate approved sources.
test('dev watcher refreshes HTML/CSS, manifest/icons, notices and TypeScript after atomic saves', { timeout: 45000 }, async () => {
  await mkdir('output', { recursive: true });
  const folder = await mkdtemp(resolve('output/watch-'));
  let child: ReturnType<typeof spawn> | undefined;
  let log = '';
  async function copied(source: string, destination = source) {
    await mkdir(join(folder, destination, '..'), { recursive: true });
    await cp(source, join(folder, destination), { recursive: true });
  }
  async function waitFor(check: () => Promise<boolean>) {
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      if (child?.exitCode !== null) throw new Error(`Watcher exited: ${log}`);
      if (await check().catch(() => false)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Watch update timed out: ${log}`);
  }
  async function save(path: string, bytes: string | Uint8Array) {
    await writeFile(join(folder, `${path}.saving`), bytes);
    await rename(join(folder, `${path}.saving`), join(folder, path));
  }
  try {
    for (const path of ['src', 'public', 'manifest.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
      'dev/artwork/upstream/LICENSE.txt', 'node_modules/lucide', 'node_modules/tldts', 'node_modules/tldts-core']) await copied(path);
    child = spawn(process.execPath, [resolve('scripts/build.ts'), '--watch'], { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', data => { log += String(data); });
    child.stderr!.on('data', data => { log += String(data); });
    await waitFor(async () => log.includes('Build ready:'));
    const changes: [string, string, string | Uint8Array][] = [
      ['src/ui/help.html', 'ui/help.html', (await readFile('src/ui/help.html', 'utf8')).replace('TabSensei help', 'Watch HTML proof')],
      ['src/ui/help.css', 'ui/help.css', (await readFile('src/ui/help.css', 'utf8')) + '\n/* watch CSS proof */\n'],
      ['manifest.json', 'manifest.json', (await readFile('manifest.json', 'utf8')).replace('TabSensei — Preview and close tabs', 'Watch manifest proof')],
      ['public/icons/icon-16.png', 'icons/icon-16.png', await readFile('public/icons/icon-32.png')],
      ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md', (await readFile('THIRD_PARTY_NOTICES.md', 'utf8')) + '\nWatch notice proof\n'],
    ];
    // Consecutive saves can overlap a rebuild; the final dist must contain both.
    for (const [source, , bytes] of changes) await save(source, bytes);
    for (const [, destination, bytes] of changes) {
      await waitFor(async () => Buffer.compare(await readFile(join(folder, 'dist', destination)), Buffer.from(bytes)) === 0);
    }
    await waitFor(async () => (await readFile(join(folder, 'dist/ui/popup-help.html'), 'utf8')).includes('Watch HTML proof'));
    await save('src/background/index.ts', (await readFile('src/background/index.ts', 'utf8')) + '\nconsole.info("watch TypeScript proof");\n');
    await waitFor(async () => (await readFile(join(folder, 'dist/background.js'), 'utf8')).includes('watch TypeScript proof'));
    assert.ok(log.split('Build ready:').length >= 3);
  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>(resolve => child!.once('exit', () => resolve()));
      child.kill(); await exited;
    }
    await rm(folder, { recursive: true, force: true });
  }
});
