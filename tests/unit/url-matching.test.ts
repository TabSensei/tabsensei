import assert from 'node:assert/strict';
import { test } from 'node:test';
import { urlKeys } from '../../src/core/url-matching.ts';
import { selectTabs } from '../../src/core/select-tabs.ts';
import { safeClosureIds } from '../../src/core/safety.ts';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { tab } from '../fixtures.ts';

const equalPages: [string, string][] = [
  ['http://EXAMPLE.com/', 'https://example.com/'],
  ['https://www.example.com/a/#/doc/1', 'http://example.com/a#/doc/1'],
  ['http://example.com:80/', 'https://example.com:443/'],
  ['https://example.com:8443/a', 'http://www.example.com:8443/a/'],
  ['https://example.com', 'http://example.com/'],
  ['http://[2001:0db8::1]/a', 'https://[2001:db8::1]/a/'],
];
for (const [a, b] of equalPages) test(`page normalization: ${a}`, () => {
  assert.ok(urlKeys(a)); assert.equal(urlKeys(a)?.page, urlKeys(b)?.page);
});
for (const [a, b] of [
  ['https://www.www.example.com/', 'https://example.com/'],
  ['https://example.com/A', 'https://example.com/a'],
  ['https://example.com/app#/doc/1', 'https://example.com/app#/doc/2'],
  ['https://example.com/a#Section', 'https://example.com/a#section'],
  ['https://example.com/a#note', 'https://example.com/a'],
  ['https://example.com/a#', 'https://example.com/a'],
  ['https://example.com/a//', 'https://example.com/a/'],
  ['https://example.com/a?x=1&y=2', 'https://example.com/a?y=2&x=1'],
  ['https://example.com/a?q=A', 'https://example.com/a?q=a'],
  ['https://example.com/a?q=one%20two', 'https://example.com/a?q=one+two'],
  ['https://example.com:8443/', 'https://example.com/'],
  ['https://example.com:80/', 'http://example.com:80/'],
  ['https://example.com/*', 'https://example.com/a'],
  ['https://alice:one@example.com/', 'https://alice:two@example.com/'],
]) test(`distinct page keys: ${a} vs ${b}`, () => assert.notEqual(urlKeys(a)?.page, urlKeys(b)?.page));

for (const raw of [undefined, null, '', 123, 'not a URL', 'http://[bad', 'file:///a', 'chrome://settings', 'about:blank', 'data:text/html,test', 'ftp://example.com/']) {
  test(`ineligible URL: ${String(raw)}`, () => assert.equal(urlKeys(raw), undefined));
}

for (const [a, b, equal] of [
  ['a.example.co.uk', 'b.example.co.uk', true],
  ['a.example.com', 'b.example.com', true],
  ['alice.github.io', 'sub.alice.github.io', true],
  ['alice.github.io', 'bob.github.io', false],
  ['www.github.io', 'github.io', false],
  ['a.city.kawasaki.jp', 'b.city.kawasaki.jp', true],
  ['a.foo.kawasaki.jp', 'b.foo.kawasaki.jp', false],
  ['a.www.ck', 'b.www.ck', true],
  ['a.foo.ck', 'b.foo.ck', false],
  ['127.0.0.1', '127.0.0.2', false],
  ['[::1]', '[0:0:0:0:0:0:0:1]', true],
  ['localhost', 'www.localhost', false],
  ['alpha.team.localhost', 'beta.team.localhost', false],
  ['alpha.team.local', 'beta.team.local', false],
  ['alpha.team.internal', 'beta.team.internal', false],
  ['alpha.team.home.arpa', 'beta.team.home.arpa', false],
  ['printer', 'otherprinter', false],
] as const) test(`PSL/fallback: ${a}, ${b}`, () => {
  assert.equal(urlKeys(`http://${a}/`)?.domain === urlKeys(`https://${b}/`)?.domain, equal);
});

test('domain ignores ports, host retains nondefault ports and normalizes www', () => {
  assert.equal(urlKeys('https://ALPHA.team.localhost:8443/#a')?.domain, 'alpha.team.localhost');
  assert.equal(urlKeys('https://example.com:8443')?.domain, urlKeys('http://example.com:8080')?.domain);
  assert.notEqual(urlKeys('https://example.com:8443')?.host, urlKeys('https://example.com')?.host);
  assert.equal(urlKeys('http://WWW.EXAMPLE.com:80')?.host, 'example.com');
});

test('duplicate survivor rules hold for every active/pinned combination', () => {
  for (let active = 0; active < 4; active++) for (let mask = 0; mask < 16; mask++) {
    const state = validateSnapshot(Array.from({ length: 4 }, (_, index) => tab(index + 1, index, {
      active: index === active, pinned: Boolean(mask & (1 << index)), url: 'https://example.com/a',
    })), 7);
    assert.ok(state);
    const unpinned = state.tabs.filter(tab => !tab.pinned);
    const survivor = unpinned.find(tab => tab.active) ?? unpinned[0];
    const ids = safeClosureIds(state, selectTabs(state, 1, 'all-duplicates'));
    assert.deepEqual(ids, unpinned.filter(tab => tab.id !== survivor?.id).map(tab => tab.id));
  }
});

test('duplicates retain clicked even when pinned, ignore ineligible URLs and foreign windows', () => {
  const state = validateSnapshot([
    tab(1, 0, { url: 'http://www.example.com/a/#x', pinned: true }),
    tab(2, 1, { url: 'https://example.com/a#x' }), tab(3, 2, { url: 'https://example.com/a#x' }),
    tab(4, 3, { url: 'file:///a' }), tab(5, 4, { url: 'file:///a' }),
    tab(6, 5, { url: 'https://example.com/a#x', windowId: 8 }),
    tab(7, 6, { url: 'https://example.com/a#y' }),
  ], 7);
  assert.ok(state);
  assert.deepEqual(safeClosureIds(state, selectTabs(state, 1, 'duplicates-page')), [2, 3]);
  assert.deepEqual(safeClosureIds(state, selectTabs(state, 1, 'all-duplicates')), [3]);
  assert.deepEqual(selectTabs(state, 4, 'duplicates-page'), []);
  assert.deepEqual(selectTabs(state, 999, 'all-duplicates'), []);
});

test('www is removed only below a registrable domain, never across tenant or local boundaries', () => {
  for (const host of ['github.io', 'github.io.', 'blogspot.com', 'co.uk', 'ck', 'localhost', 'myapp.local:3000', 'printer.home.arpa']) {
    const a = 'https://www.' + host + '/a';
    const b = 'https://' + host + '/a';
    const snapshot = validateSnapshot([tab(1, 0, { url: a }), tab(2, 1, { url: b })])!;
    for (const command of ['same-host', 'same-domain', 'duplicates-page', 'all-duplicates'] as const)
      assert.deepEqual(selectTabs(snapshot, 1, command), [], host + ' ' + command);
  }
  assert.equal(urlKeys('http://www./a')?.host, 'www.');
  assert.equal(urlKeys('https://www.alice.github.io/')?.host, 'alice.github.io');
});
