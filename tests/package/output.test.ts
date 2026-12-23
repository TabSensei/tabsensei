import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { filesUnder, packageExtension, releasePath } from '../../scripts/package.ts';

const expected = [
  'LICENSE', 'THIRD_PARTY_NOTICES.md', 'background.js', 'licenses/tldts-core.txt', 'licenses/tldts.txt',
  'manifest.json', 'licenses/lucide.txt', 'ui/popup.js', 'ui/theme.css', 'ui/popup.css', 'ui/guide.js', 'ui/popup-help.html', 'ui/help.css', 'ui/help.html', 'ui/popup.html', 'ui/popup-privacy.html', 'ui/privacy.html',
  'vendor/PSL-LICENSE.txt', 'vendor/PSL-NOTICE.txt',
  'icons/icon-16.png', 'icons/icon-32.png', 'icons/icon-128.png',
  'licenses/artwork-source.txt',
].sort();

test('the ZIP includes the project MIT license and unmodified third-party notices', async () => {
  const zip = unzipSync(await readFile(await releasePath()));
  const pkg = JSON.parse(await readFile('package.json', 'utf8'));
  assert.equal(pkg.license, 'MIT');
  assert.match(await readFile('LICENSE', 'utf8'), /^MIT License\n/);
  for (const [source, packaged] of [
    ['LICENSE', 'LICENSE'],
    ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
    ['dev/artwork/upstream/LICENSE.txt', 'licenses/artwork-source.txt'],
    ['node_modules/lucide/LICENSE', 'licenses/lucide.txt'],
    ['node_modules/tldts/LICENSE', 'licenses/tldts.txt'],
    ['node_modules/tldts-core/LICENSE', 'licenses/tldts-core.txt'],
    ['public/vendor/PSL-LICENSE.txt', 'vendor/PSL-LICENSE.txt'],
  ] as const) {
    assert.deepEqual(Buffer.from(zip[packaged] ?? []), await readFile(source), packaged);
  }
});

test('toolbar and native menu share the verified Wise Owl at each declared size', async () => {
  const ledger = JSON.parse(await readFile('dev/artwork/import-manifest.json', 'utf8')) as {
    derivatives: { destination: string; sha256: string }[];
  };
  const icons = ledger.derivatives.filter(file => file.destination.startsWith('public/icons/'));
  const sizes = [16, 32, 128];
  assert.deepEqual(icons.map(file => file.destination), sizes.map(size => 'public/icons/icon-' + size + '.png'));
  for (const [index, file] of icons.entries()) {
    const bytes = await readFile(file.destination.replace('public/', 'dist/'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    // PNG IHDR stores the dimensions at offsets 16 and 20, then bit depth and color type.
    const size = sizes[index];
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
    assert.equal(bytes[25], 6, 'RGBA artwork preserves transparent corners');
  }
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8')) as {
    icons: Record<string, string>; action: { default_icon: Record<string, string> };
  };
  assert.deepEqual(manifest.icons, manifest.action.default_icon);
  assert.deepEqual(manifest.action.default_icon, { '16': 'icons/icon-16.png', '32': 'icons/icon-32.png', '128': 'icons/icon-128.png' });
});

test('ZIP contains exactly runtime resources and notices; extracted bytes match build', async () => {
  const zip = unzipSync(await readFile(await releasePath()));
  assert.deepEqual(Object.keys(zip).sort(), expected);
  assert.deepEqual(await filesUnder('dist'), expected);
  assert.deepEqual(await filesUnder('release/extracted'), expected);
  for (const name of expected) {
    assert.deepEqual(Buffer.from(zip[name] ?? []), await readFile(`dist/${name}`));
    assert.deepEqual(await readFile(`release/extracted/${name}`), await readFile(`dist/${name}`));
  }
});

test('packaging is repeatable for identical build input', async () => {
  const before = await readFile(await releasePath());
  await packageExtension();
  assert.deepEqual(await readFile(await releasePath()), before);
});

test('manifest and generated files exclude remote code and development hooks', async () => {
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8')) as Record<string, unknown>;
  assert.deepEqual(manifest['permissions'], ['tabs', 'contextMenus', 'storage', 'alarms']);
  assert.equal(manifest['manifest_version'], 3);
  assert.equal(manifest['minimum_chrome_version'], '123');
  assert.equal((manifest['action'] as Record<string,unknown>)['default_popup'], 'ui/popup.html');
  for (const key of ['host_permissions', 'content_scripts', 'externally_connectable', 'update_url']) {
    assert.equal(manifest[key], undefined);
  }
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string; private: boolean };
  assert.equal(manifest['version'], pkg.version);
  assert.equal(pkg.private, true);
  const csp = manifest['content_security_policy'] as { extension_pages: string };
  assert.match(csp.extension_pages, /connect-src 'none'/);
  for (const name of expected.filter(name => /\.(js|html|css|json)$/.test(name))) {
    const source = await readFile(`dist/${name}`, 'utf8');
    assert.doesNotMatch(source, /\b(?:eval|fetch|importScripts)\s*\(|new\s+(?:Function|WebSocket|XMLHttpRequest)|sourceMappingURL|localhost:\d|127\.0\.0\.1|__test|playwright|\/Users\//);
    assert.doesNotMatch(source, /(?:src|href)=["']https?:|@import\s|url\(["']?https?:/);
  }
});


test('popup views retain complete help/privacy content with only sizing and local navigation changed', async () => {
  assert.equal(await readFile('dist/ui/popup-help.html', 'utf8'),
    (await readFile('dist/ui/help.html', 'utf8')).replace('class="quick-help"', 'class="quick-help action-popup"')
      .replace('<main>', '<main><a class="back" href="popup.html">Back to commands</a>')
      .replace('href="privacy.html"', 'href="popup-privacy.html"'));
  assert.equal(await readFile('dist/ui/popup-privacy.html', 'utf8'),
    (await readFile('dist/ui/privacy.html', 'utf8')).replace('<body>', '<body class="action-popup">')
      .replace('href="help.html"', 'href="popup-help.html"'));
});
