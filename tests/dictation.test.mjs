import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { __TAURI__: { core: {} } };
const { place } = await import('../ui/dictation.js');

test('ucapan disisipkan dengan spasi seperlunya', () => {
  assert.deepEqual(place('', 'halo', ''), { value: 'halo', caret: 4 });
  assert.deepEqual(place('a', 'b', 'c'), { value: 'a b c', caret: 3 });
  assert.equal(place('a ', 'b', '\nc').value, 'a b\nc');
  assert.deepEqual(place('a', '', 'c'), { value: 'ac', caret: 1 });
});
