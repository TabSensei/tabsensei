import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { selectTabsToRight } from '../../src/core/select-tabs.ts';
import { safeClosureIds } from '../../src/core/safety.ts';
import { tab } from '../fixtures.ts';

function snapshot(raw: unknown[]) {
  const result = validateSnapshot(raw, 7);
  assert.ok(result);
  return result;
}

test('right selection uses snapshot indices and clicked tab, not array order or active', () => {
  const state = snapshot([tab(4, 3), tab(1, 0), tab(3, 2), tab(2, 1)]);
  assert.deepEqual(selectTabsToRight(state, 2), [3, 4]);
  assert.deepEqual(selectTabsToRight(state, 4), []);
  assert.deepEqual(selectTabsToRight(state, 999), []);
});

test('pins, foreign IDs, repeated candidates and out-of-window records cannot close', () => {
  const state = snapshot([tab(1, 0), tab(2, 1, { pinned: true }), tab(3, 2), tab(4, 3, { windowId: 8 })]);
  assert.deepEqual(safeClosureIds(state, [2, 3, 3, 4, 999]), [3]);
});

test('shared safety preserves active only if selection would empty the observed window', () => {
  const state = snapshot([tab(1, 0), tab(2, 1), tab(3, 2)]);
  assert.deepEqual(safeClosureIds(state, [1, 2, 3]), [2, 3]);
  assert.deepEqual(safeClosureIds(state, [1, 3]), [1, 3]);
  assert.deepEqual(safeClosureIds(snapshot([tab(1, 0)]), [1]), []);
  assert.deepEqual(safeClosureIds(snapshot([tab(1, 0), tab(2, 1, { pinned: true })]), [1, 2]), [1]);
});

test('models and arrays are frozen and contain only necessary fields', () => {
  const raw = { ...tab(1, 0), title: 'private', url: 'https://private.invalid' };
  const state = snapshot([raw]);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.tabs));
  assert.ok(Object.isFrozen(state.tabs[0]));
  assert.deepEqual(Object.keys(state.tabs[0] ?? {}).sort(), ['active', 'id', 'index', 'pinned', 'url', 'windowId']);
  raw.index = 4;
  assert.equal(state.tabs[0]?.index, 0);
});

const invalidCases: [string, unknown[]][] = [
  ['empty', []], ['missing ID', [{ ...tab(1, 0), id: undefined }]],
  ['negative ID', [{ ...tab(1, 0), id: -1 }]],
  ['fractional index', [{ ...tab(1, 0), index: 0.5 }]],
  ['nonfinite index', [{ ...tab(1, 0), index: Infinity }]],
  ['unsafe ID', [{ ...tab(1, 0), id: Number.MAX_SAFE_INTEGER + 1 }]],
  ['missing pin', [{ ...tab(1, 0), pinned: undefined }]],
  ['string active', [{ ...tab(1, 0), active: 'true' }]],
  ['duplicate ID', [tab(1, 0), tab(1, 1, { active: false })]],
  ['duplicate index', [tab(1, 0), tab(2, 0)]],
  ['no active', [tab(2, 0)]],
  ['multiple active', [tab(1, 0), tab(2, 1, { active: true })]],
  ['invalid record', [tab(1, 0), null]],
];
for (const [name, raw] of invalidCases) {
  test(`invalid snapshot fails closed: ${name}`, () => assert.equal(validateSnapshot(raw, 7), undefined));
}

test('current-window snapshot rejects mixed windows and accepts browser ID zero', () => {
  assert.equal(validateSnapshot([tab(1, 0), tab(2, 1, { windowId: 8 })]), undefined);
  assert.ok(validateSnapshot([tab(0, 0, { windowId: 0, active: true })], 0));
});
