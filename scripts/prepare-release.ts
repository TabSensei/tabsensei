import { releasePath } from './package.ts';
import { privacyPage } from './privacy-page.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
await mkdir('docs/privacy', { recursive: true });
const html = await privacyPage();
await writeFile('docs/privacy/index.html', html);

const pairs = [
  ['LICENSE', 'LICENSE'],
  ['node_modules/lucide/LICENSE', 'licenses/lucide.txt'],
  ['node_modules/tldts/LICENSE', 'licenses/tldts.txt'],
  ['node_modules/tldts-core/LICENSE', 'licenses/tldts-core.txt'],
  ['dev/artwork/upstream/LICENSE.txt', 'licenses/artwork-source.txt'],
  ['public/vendor/PSL-LICENSE.txt', 'vendor/PSL-LICENSE.txt'],
  ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
] as const;
const notices = [];
for (const [origin, packaged] of pairs) {
  const bytes = await readFile(origin);
  assert.deepEqual(await readFile(`dist/${packaged}`), bytes);
  assert.deepEqual(await readFile(`release/extracted/${packaged}`), bytes);
  notices.push({ origin, packaged, sha256: digest(bytes), result: 'verbatim in build and extracted ZIP' });
}
const ledger = JSON.parse(await readFile('dev/artwork/import-manifest.json', 'utf8')) as {
  derivatives: { destination: string; sha256: string }[];
  files: { source: string; destination: string; sha256: string }[];
};
// A normal checkout verifies the shipped assets against their recorded hashes.
// Maintainers may additionally compare the original artwork during an import.
const upstream = process.env['TABSENSEI_ARTWORK_SOURCE'];
for (const item of ledger.files) {
  assert.equal(digest(await readFile(item.destination)), item.sha256, item.destination);
  if (upstream) assert.equal(digest(await readFile(join(upstream, item.source))), item.sha256, item.source);
}
for (const item of ledger.derivatives) {
  assert.equal(digest(await readFile(item.destination)), item.sha256, item.destination);
}
const zip = await readFile(await releasePath());
await mkdir('docs/release', { recursive: true });
await writeFile('docs/release/local-artifacts.json', JSON.stringify({
  preparedAt: new Date().toISOString(), publication: 'local only; not submitted',
  zip: { path: await releasePath(), bytes: zip.length, sha256: digest(zip) },
  privacy: { path: 'docs/privacy/index.html', sha256: digest(Buffer.from(html)), source: 'src/ui/privacy.html', standalone: true },
  notices, importedArtworkFilesVerified: ledger.files.length, derivedArtworkFilesVerified: ledger.derivatives.length,
}, null, 2) + '\n');
console.log(`Standalone privacy prepared. Verified ${notices.length} notices and ${ledger.files.length + ledger.derivatives.length} artwork files.`);
