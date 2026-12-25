import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { __TAURI__: { core: {} } };
const { place } = await import('../ui/dictation.js');

test('dictated text is inserted with spaces where needed', () => {
  assert.deepEqual(place('', 'hello', ''), { value: 'hello', caret: 5 });
  assert.deepEqual(place('a', 'b', 'c'), { value: 'a b c', caret: 3 });
  assert.equal(place('a ', 'b', '\nc').value, 'a b\nc');
  assert.deepEqual(place('a', '', 'c'), { value: 'ac', caret: 1 });
});

test('the wave shows silence low, speech clearly, and never leaves its box', async () => {
  const { height } = await import('../ui/wave.js');
  assert.equal(height(0), 0);
  assert.ok(height(0.002) < 0.1 && height(0.05) > 0.4 && height(0.05) < 0.6 && height(5) === 1 && height(-1) === 0);
});
