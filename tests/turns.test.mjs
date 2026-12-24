import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
globalThis.localStorage = { getItem: () => null };
const { ago, bars, fromTools, turnStore } = await import('../ui/turns.js');

test('files changed through tools, for folders without git', () => {
  const edit = (path, oldText, newText, status = 'completed') => ({ status, content: [{ type: 'diff', path, oldText, newText }] });
  assert.deepEqual(fromTools([edit('D:/p/src/a.js', 'x\n', 'y\n'), edit('D:\\p\\src\\a.js', 'y\n', 'y\nz\n'), edit('D:\\p\\b.md', undefined, 'q\n'), edit('D:\\p\\c', 'a', 'b', 'failed'), { status: 'completed' }], 'd:\\P'), [
    { path: 'src\\a.js', kind: 'modified', added: 2, removed: 1 }, { path: 'b.md', kind: 'new', added: 1, removed: 0 }]);
});

test('small changes stay visible next to large ones', () => {
  assert.deepEqual([bars({ added: 500, removed: 1 }, 500), bars({ added: 0, removed: 0 }, 5), bars({ added: null, removed: null }, 5)], [[28, 3], [0, 0], [0, 0]]);
});

test('time since', () => assert.deepEqual([10_000, 60_000, 4 * 60_000, 3_600_000, 50 * 3_600_000].map((x) => ago(0, x)), ['just now', '1 minute ago', '4 minutes ago', '1 hour ago', '2 days ago']));

test('a later turn with the same number replaces what was undone', () => {
  let data = {};
  const turns = turnStore({ get: (k, d) => data[k] ?? d, set: (k, v) => { data[k] = v; } });
  for (const n of [1, 2, 3]) turns.put('a', { n });
  turns.put('a', { n: 2, added: true });
  assert.deepEqual(turns.of('a'), [{ n: 1 }, { n: 2, added: true }]);
  turns.room('a', 'a');
  turns.move('a', 'b');
  turns.room('b', 'b');
  turns.room('b', 'a');
  assert.deepEqual([turns.of('a'), turns.of('b').length], [[], 2]);
  assert.deepEqual([turns.drop('b').sort(), turns.drop('b'), data], [['a', 'b'], [], { turns: {}, 'turn-rooms': {} }]);
});
