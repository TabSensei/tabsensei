import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], { encoding: 'utf8' }).trim();
const read = (path: string) => readFileSync(path, 'utf8');
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const versionFiles = ['manifest.json', 'package.json', 'package-lock.json'];

export function checkVersion(version: string) {
  assert.match(version, /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/);
  assert(version !== '0.0.0' && version.split('.').every(n => Number(n) <= 65535), 'Invalid Chrome version');
}

function value(version: string) {
  checkVersion(version);
  return version.split('.').reduce((sum, part) => sum * 65536 + Number(part), 0);
}

function checkVersions(version: string, source: (path: string) => string) {
  for (const file of versionFiles) {
    const data = JSON.parse(source(file));
    assert.equal(data.version, version, file);
    if (file === 'package-lock.json') assert.equal(data.packages[''].version, version, file);
  }
}

function bump(version: string) {
  assert(!git('status', '--porcelain', '--', ...versionFiles, 'CHANGELOG.md'), 'Commit version files and changelog first');
  const previous = JSON.parse(read('manifest.json')).version;
  checkVersions(previous, read);
  assert(value(version) > value(previous), 'Release version must increase');
  const changelog = read('CHANGELOG.md');
  const header = '# TabSensei changelog\n';
  assert(!changelog.includes('(Unreleased)') && changelog.startsWith(header), 'Finish the open release first');
  const edits = new Map<string, string>();
  for (const file of versionFiles) {
    // Preserve hand-formatted JSON and leave dependency versions alone.
    let remaining = file === 'package-lock.json' ? 2 : 1;
    const next = read(file).replace(/"version":\s*"[^"]+"/g, field =>
      remaining-- > 0 ? `"version": "${version}"` : field);
    edits.set(file, next);
  }
  checkVersions(version, file => edits.get(file)!);
  for (const [file, next] of edits) writeFileSync(file, next);
  writeFileSync('CHANGELOG.md', header + `\n## ${version} (Unreleased)\n\n- TODO\n` + changelog.slice(header.length));
}

export function notesFor(version: string, changelog: string, published = false) {
  const heading = published ? version : version + ' (Unreleased)';
  const sections = changelog.replaceAll('\r\n', '\n').split(/^## /m).slice(1)
    .filter(section => section.startsWith(`${heading}\n`));
  assert.equal(sections.length, 1, 'Expected one matching changelog section');
  const notes = sections[0]!.split('\n').slice(1).join('\n').trim();
  assert(notes && !notes.includes('TODO'), 'Complete the release notes first');
  return notes + '\n';
}

function build(commit: string, filename: string) {
  const dir = mkdtempSync(join(tmpdir(), 'tabsensei-release-'));
  try {
    const archive = join(dir, 'source.tar');
    git('archive', '--format=tar', '--output', archive, commit);
    const run = (command: string, ...args: string[]) =>
      execFileSync(command, args, { cwd: dir, stdio: 'inherit' });
    run('tar', '-xf', archive);
    rmSync(archive);
    const cli = process.env['npm_execpath'];
    const npm = (...args: string[]) => cli ? run(process.execPath, cli, ...args) : run('npm', ...args);
    npm('ci', '--prefer-offline', '--no-audit', '--no-fund');
    npm('run', 'check');
    const zip = readFileSync(join(dir, 'release', filename));
    const policy = join(dir, 'docs/privacy/index.html');
    const original = hash(readFileSync(policy));
    run(process.execPath, 'scripts/prepare-release.ts');
    assert.equal(hash(readFileSync(policy)), original, 'Regenerate the standalone privacy page');
    npm('run', 'test:browser');
    assert.equal(hash(readFileSync(join(dir, 'release', filename))), hash(zip), 'Browser build differs');
    return zip;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function release(action: 'prepare' | 'verify', version: string, ref: string, original?: string) {
  checkVersion(version);
  assert.match(ref, /^[a-f0-9]{7,40}$/, 'Supply an explicit source commit');
  const commit = git('rev-parse', '--verify', ref + '^{commit}');
  assert(commit.startsWith(ref), 'Expected a commit hash, not a named ref');
  git('merge-base', '--is-ancestor', commit, 'refs/heads/main');
  const source = (path: string) => git('show', commit + ':' + path);
  checkVersions(version, source);
  assert.equal(process.versions.node, source('.nvmrc'), 'Use the Node version pinned by the source commit');
  const tags = git('tag', '--list', 'v*', '--sort=-version:refname').split('\n')
    .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag));
  const published = tags.includes('v' + version);
  const previous = tags.find(tag => value(tag.slice(1)) < value(version));
  assert(previous, 'Fetch the previous release tag before preparing a candidate');
  if (!published || action === 'prepare') assert.equal(tags[0], previous, 'Release version must increase');
  if (published) assert.equal(git('rev-parse', 'refs/tags/v' + version + '^{commit}'), commit, 'Wrong tagged commit');
  git('merge-base', '--is-ancestor', 'refs/tags/' + previous, commit);
  const notes = notesFor(version, read('CHANGELOG.md'), published);
  const filename = `tabsensei-${version}.zip`;
  const dir = join('output', 'releases', version, commit);
  const path = join(dir, filename);
  const zip = action === 'prepare' ? build(commit, filename) : readFileSync(path);
  const sha256 = hash(zip);
  if (published) {
    const message = git('for-each-ref', '--format=%(contents)', 'refs/tags/v' + version);
    assert(message.split('\n').includes(sha256), 'Tagged package checksum differs');
  }
  if (original) assert.equal(hash(readFileSync(original)), sha256, 'Original ZIP differs from candidate');
  const files = unzipSync(zip);
  const manifest = JSON.parse(strFromU8(files['manifest.json']!));
  assert.deepEqual(manifest, JSON.parse(source('manifest.json')), 'Packaged manifest differs from source');
  assert.equal(manifest.name, 'TabSensei');
  const prior = (file: string) => git('show', `refs/tags/${previous}:${file}`);
  assert.equal(JSON.parse(prior('manifest.json')).version, previous.slice(1), 'Invalid baseline tag');
  const permissions = (data: Record<string, string[]>): string[] => ['permissions', 'optional_permissions',
    'host_permissions', 'optional_host_permissions'].flatMap(key =>
    (data[key] ?? []).map((p: string) => key === 'permissions' ? p : key + ':' + p)).sort();
  const before = permissions(JSON.parse(prior('manifest.json')));
  const after = permissions(manifest);
  const receipt = {
    version, commit, filename, sha256, bytes: zip.length, files: Object.keys(files).sort(),
    notesSha256: hash(notes), previous, permissions: after,
    added: after.filter(p => !before.includes(p)), removed: before.filter(p => !after.includes(p)),
    privacyChanged: prior('src/ui/privacy.html') !== source('src/ui/privacy.html'),
  };
  const outputs = {
    [filename]: zip, [filename + '.sha256']: `${sha256}  ${filename}\n`,
    'notes.md': notes, 'candidate.json': JSON.stringify(receipt, null, 2) + '\n',
  };
  if (action === 'prepare' && !existsSync(dir)) {
    const parent = join('output', 'releases', version);
    mkdirSync(parent, { recursive: true });
    const staging = mkdtempSync(join(parent, '.prepare-'));
    try {
      for (const [name, bytes] of Object.entries(outputs)) writeFileSync(join(staging, name), bytes);
      renameSync(staging, dir);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  for (const [name, bytes] of Object.entries(outputs)) {
    assert.equal(hash(readFileSync(join(dir, name))), hash(bytes), 'Candidate mismatch in ' + name);
  }
  console.log(`Verified ${path}\nSHA-256 ${sha256}\nPermissions: ${after.join(', ')}`);
  if (receipt.added.length || receipt.removed.length || receipt.privacyChanged) {
    console.warn(`Review changes since ${previous}: added [${receipt.added}], removed [${receipt.removed}], privacy changed: ${receipt.privacyChanged}`);
  }
}

if (import.meta.main) {
  const [action, version, ref, original, ...extra] = process.argv.slice(2);
  assert(version && !extra.length, 'Expected version and, for prepare/verify, a source commit and optional original ZIP');
  checkVersion(version);
  if (action === 'version' && ref === undefined) bump(version);
  else {
    assert((action === 'prepare' || action === 'verify') && ref, 'Expected prepare/verify VERSION COMMIT [ZIP]');
    release(action, version, ref, original);
  }
}
