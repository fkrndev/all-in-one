import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
globalThis.localStorage = { getItem: () => null };
const { stamp, bars, fromTools, turnStore } = await import('../ui/turns.js');

test('files changed through tools, for folders without git', () => {
  const edit = (path, oldText, newText, status = 'completed') => ({ status, content: [{ type: 'diff', path, oldText, newText }] });
  assert.deepEqual(fromTools([edit('D:/p/src/a.js', 'x\n', 'y\n'), edit('D:\\p\\src\\a.js', 'y\n', 'y\nz\n'), edit('D:\\p\\b.md', undefined, 'q\n'), edit('D:\\p\\c', 'a', 'b', 'failed'), { status: 'completed' }], 'd:\\P'), [
    { path: 'src\\a.js', kind: 'modified', added: 2, removed: 1 }, { path: 'b.md', kind: 'new', added: 1, removed: 0 }]);
});

test('small changes stay visible next to large ones', () => {
  assert.deepEqual([bars({ added: 500, removed: 1 }, 500), bars({ added: 0, removed: 0 }, 5), bars({ added: null, removed: null }, 5)], [[28, 3], [0, 0], [0, 0]]);
});

test('the time of a message says as much as is needed', () => {
  const now = new Date(2026, 11, 28, 9, 0).getTime(), at = (...x) => stamp(new Date(...x).getTime(), now);
  assert.equal(at(2026, 11, 28, 0, 5), '00:05');
  assert.equal(at(2026, 11, 27, 23, 59), 'Yesterday, 23:59');
  assert.equal(at(2026, 11, 25, 14, 5), 'Friday, 14:05');
  assert.match(at(2026, 11, 20, 14, 5), /Sun,? 20 Dec, 14:05/);
  assert.match(at(2026, 10, 30, 8, 0), /Mon,? 30 Nov, 08:00/);
  assert.equal(at(2025, 11, 27, 8, 0), '27 Dec 2025, 08:00');
  assert.equal(stamp(new Date(2027, 0, 1, 7, 0).getTime(), new Date(2027, 0, 1, 8, 0).getTime()), '07:00');
});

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
