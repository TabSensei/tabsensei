import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMANDS, INACTIVITY_AGES } from '../../src/core/commands.ts';
import { selectTabs } from '../../src/core/select-tabs.ts';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { executeCommand } from '../../src/background/execute-command.ts';
import { tab, lookup } from '../fixtures.ts';

const now = 2_000_000_000;
const age = 8 * 24 * 60 * 60 * 1000;
const records = [
  { ...tab(1, 0), url: 'https://example.com/a', groupId: 0, discarded: true, audible: true, mutedInfo: { muted: false }, lastAccessed: now - age },
  { ...tab(5, 1), url: 'https://example.com/a', groupId: 0, discarded: false, audible: false, mutedInfo: { muted: false }, lastAccessed: now - age },
  { ...tab(2, 2), url: 'http://www.example.com/a/', groupId: 0, discarded: true, audible: true, mutedInfo: { muted: false }, lastAccessed: now - age },
  { ...tab(3, 3), url: 'chrome://settings', groupId: -1, discarded: false, audible: true, mutedInfo: { muted: true }, lastAccessed: now },
  { ...tab(4, 4), url: 'file:///a', groupId: 5, discarded: true, audible: true, mutedInfo: { muted: false }, lastAccessed: now - age },
];
const expected: Record<typeof COMMANDS[number]['id'], number[]> = {
  'tabs-left': [5], 'tabs-right': [3, 4], 'other-tabs': [5, 3, 4],
  'same-host': [5], 'same-domain': [5], 'duplicates-page': [5], 'all-duplicates': [5],
  'same-group': [5], 'ungrouped': [3], 'not-viewed-hour': [5],
  'not-viewed-day': [5], 'not-viewed-week': [5], 'discarded': [4], 'audible': [4],
};

for (const { id } of COMMANDS) {
  test(`${id}: matches/nonmatches, pins, snapshot IDs and other windows through execution`, async () => {
    for (const pin of [false, true]) {
      const removed: number[] = [];
      const raw = records.map(record => ({ ...record, pinned: pin }));
      raw.push({ ...records[1]!, id: 99, index: 99, windowId: 8 });
      const result = await executeCommand({
        get: lookup(raw),
        async query(query) { assert.deepEqual(query, { windowId: 7 }); return raw; },
        async remove(id) { removed.push(id); },
      }, id, { id: 2, windowId: 7 }, now);
      assert.deepEqual(removed, pin ? [] : expected[id]);
      assert.equal(result.status, pin ? 'noop' : 'completed');
    }
  });
}

test('group zero is valid; ungrouped or unknown clicked group is no-op', () => {
  for (const groupId of [-1, undefined]) {
    const raw = [{ ...records[0], groupId }, records[1]];
    const state = validateSnapshot(raw, 7); assert.ok(state);
    assert.deepEqual(selectTabs(state, 1, 'same-group', now), []);
  }
});

for (const command of Object.keys(INACTIVITY_AGES) as (keyof typeof INACTIVITY_AGES)[]) {
  test(`${command}: strictly before cutoff; invalid, active and future times excluded`, () => {
    const cutoff = now - INACTIVITY_AGES[command];
    const times = [cutoff - 1, cutoff, cutoff + 1, undefined, NaN, Infinity, -1, now + 1, 0];
    // Direct pure model deliberately includes invalid values to test the selector independently.
    const tabs = times.map((lastActivated, index) => ({ ...tab(index + 2, index + 1), ...(lastActivated === undefined ? {} : { lastActivated }) }));
    tabs.unshift({ ...tab(1, 0), lastActivated: 0 });
    assert.deepEqual(selectTabs({ windowId: 7, tabs }, 1, command, now), [2, 10]);
    for (const invalidNow of [undefined, NaN, Infinity, -1]) {
      assert.deepEqual(selectTabs({ windowId: 7, tabs }, 1, command, invalidNow), []);
    }
  });
}

test('unknown audio/mute/discard/group metadata never becomes a positive match', () => {
  const state = validateSnapshot([tab(1, 0), { ...tab(2, 1), audible: true },
    { ...tab(3, 2), discarded: 'true', groupId: -2, mutedInfo: { muted: 'false' } }], 7);
  assert.ok(state);
  for (const command of ['audible', 'discarded', 'ungrouped'] as const) assert.deepEqual(selectTabs(state, 1, command, now), []);
});

test('snapshot extracts validated behavior metadata and never retains title or mutedInfo object', () => {
  const state = validateSnapshot([{ ...records[0], title: 'secret', extra: 'unused' }], 7); assert.ok(state);
  assert.deepEqual(state.tabs[0], { id: 1, windowId: 7, index: 0, active: true, pinned: false,
    url: 'https://example.com/a', groupId: 0, lastActivated: now - age, discarded: true, audible: true, muted: false });
});

test('all-selecting commands preserve an active survivor when they would empty a window', async () => {
  for (const command of ['ungrouped', 'discarded', 'audible'] as const) {
    const removed: number[] = [];
    const raw = [records[0], records[2]].map(record => ({ ...record, groupId: -1 }));
    await executeCommand({ get: lookup(raw), async query() { return raw; },
      async remove(id) { removed.push(id); } }, command, { id: 1, windowId: 7 }, now);
    assert.deepEqual(removed, [2]);
  }
});
