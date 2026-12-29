import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import { checkVersion, notesFor } from '../../scripts/release.ts';

test('release versions and changelog entries are unambiguous', () => {
  for (const invalid of ['0.0.0', '0.02.0', '1.0', '1.0.65536', '../2.0.0', '1.0.0-rc1']) {
    assert.throws(() => checkVersion(invalid));
  }
  const section = '## 1.0.0 (Unreleased)\n\n- Change\n';
  assert.equal(notesFor('1.0.0', section + '## 0.9.0\n- Earlier\n'), '- Change\n');
  assert.throws(() => notesFor('1.0.0', section.repeat(2)));
  assert.throws(() => notesFor('1.0.0', section.replace('Change', 'TODO')));
  assert.throws(() => notesFor('1.0.0', section, true));
});

test('a release uses the pinned commit, validates its ZIP and protects earlier candidates', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env['npm_config_offline'] = 'true';
  env['GIT_CONFIG_GLOBAL'] = join(cwd, 'no-global-config');
  env['GIT_CONFIG_NOSYSTEM'] = '1';
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const git = (...args: string[]) => run('git', ...args);
  const release = (...args: string[]) => run(process.execPath, resolve('scripts/release.ts'), ...args);
  const write = (file: string, data: string | Uint8Array) => writeFileSync(join(cwd, file), data);
  const read = (file: string) => readFileSync(join(cwd, file), 'utf8');
  git('init', '-b', 'main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'tag.gpgSign', 'false');
  git('config', 'core.autocrlf', 'false');
  const base = { name: 'tabsensei', version: '1.0.0' };
  const manifest = { ...base, name: 'TabSensei', permissions: ['tabs'] };
  const scripts = { check: 'node fixture.mjs', 'test:browser': 'node fixture.mjs' };
  write('package.json', JSON.stringify({ ...base, scripts }));
  write('package-lock.json', JSON.stringify({ ...base, lockfileVersion: 3, packages: { '': base } }));
  write('manifest.json', JSON.stringify(manifest));
  write('CHANGELOG.md', '# TabSensei changelog\n\n## 1.0.0\n\n- First\n');
  write('.nvmrc', process.versions.node);
  for (const dir of ['scripts', 'docs/privacy', 'src/ui']) mkdirSync(join(cwd, dir), { recursive: true });
  write('scripts/prepare-release.ts', '');
  write('docs/privacy/index.html', 'Test');
  write('src/ui/privacy.html', 'First');
  git('add', '.');
  git('commit', '-m', 'Base');
  git('tag', '-a', 'v1.0.0', '-m', 'First');
  assert.throws(() => release('version', '0.9.9'));
  release('version', '1.1.0');
  assert.equal(read('CHANGELOG.md'), '# TabSensei changelog\n\n## 1.1.0 (Unreleased)\n\n- TODO\n\n## 1.0.0\n\n- First\n');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].version, '1.1.0');
  write('CHANGELOG.md', read('CHANGELOG.md').replace('TODO', 'Second'));
  write('manifest.json', JSON.stringify({ ...manifest, version: '1.1.0', permissions: ['tabs', 'storage'] }));
  write('src/ui/privacy.html', 'Second');
  const zip = zipSync({ 'manifest.json': Buffer.from(read('manifest.json')) });
  write('fixture.mjs', `import { mkdirSync, writeFileSync } from 'node:fs';
    mkdirSync('release', {recursive:true});
    writeFileSync('release/tabsensei-1.1.0.zip', Buffer.from('${Buffer.from(zip).toString('base64')}', 'base64'));`);
  git('add', '.');
  git('commit', '-m', 'Release candidate');
  const source = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-m', 'Later website change');
  const dir = 'output/releases/1.1.0/' + source + '/';
  const args = ['1.1.0', source];
  assert.throws(() => release('prepare', '1.1.1', source));
  assert.throws(() => release('prepare', ...args, 'manifest.json'));
  release('prepare', ...args);
  const candidate = JSON.parse(read(dir + 'candidate.json'));
  assert.equal(candidate.commit, source);
  assert.equal(candidate.privacyChanged, true);
  assert.deepEqual(candidate.added, ['storage']);
  write('original.zip', zip);
  release('verify', ...args, 'original.zip');
  assert.throws(() => release('verify', ...args, 'manifest.json'));
  for (const file of ['candidate.json', 'notes.md', candidate.filename + '.sha256', candidate.filename]) {
    const original = readFileSync(join(cwd, dir + file));
    write(dir + file, 'changed');
    assert.throws(() => release('verify', ...args));
    if (file === 'notes.md') {
      assert.throws(() => release('prepare', ...args));
      assert.equal(read(dir + file), 'changed');
    }
    write(dir + file, original);
  }
  write('CHANGELOG.md', read('CHANGELOG.md').replace(' (Unreleased)', ''));
  git('tag', '-a', 'v1.1.0', source, '-m', candidate.sha256);
  release('verify', ...args);
  assert.throws(() => release('prepare', ...args));
});
