import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { comboOf, refused } = await import('../ui/shortcuts.js');
const { looksLikeFile } = await import('../ui/files.js');

test('key presses have one name on every layout', () => {
  const press = (key, code, more = {}) => comboOf({ key, code, ctrlKey: true, altKey: false, shiftKey: false, ...more });
  assert.equal(press('n', 'KeyN'), 'Ctrl+N');
  assert.equal(press('D', 'KeyD', { shiftKey: true }), 'Ctrl+Shift+D');
  assert.equal(press('}', 'BracketRight', { shiftKey: true }), 'Ctrl+Shift+]');
  assert.equal(press('+', 'Equal', { shiftKey: true }), 'Ctrl+Shift+=');
  assert.equal(press('+', 'NumpadAdd'), 'Ctrl++');
  assert.equal(press('Tab', 'Tab', { shiftKey: true }), 'Ctrl+Shift+Tab');
  assert.equal(comboOf({ key: 'a', ctrlKey: false }), 'A');
});

test('only text that looks like a file gets the file menu', () => {
  for (const text of ['src/app.js', 'a b.txt', 'src\\x.rs:12', 'app.ts:3-9', '.gitignore.bak']) assert.ok(looksLikeFile(text), text);
  for (const text of ['npm run dev', 'https://a.com/x.js', 'foo()', 'let a = 1', 'a.js\nb.js']) assert.ok(!looksLikeFile(text), text);
});

test('keys that are taken or needed for typing are refused', () => {
  const one = { keys: ['Ctrl+N'], label: 'New session' }, two = { keys: ['Ctrl+K'], label: 'Search' }, list = [one, two];
  assert.equal(refused(list, one, 'Ctrl+J'), null);
  assert.equal(refused(list, one, 'F8'), null);
  assert.equal(refused(list, one, 'Ctrl+N'), null, 'its own keys');
  assert.match(refused(list, one, 'Ctrl+K'), /already used for “Search”/);
  for (const combo of ['Ctrl+C', 'Ctrl+V', 'Alt+F4', 'Enter', 'Shift+Tab', 'A', 'Shift+A', 'Ctrl+Enter']) assert.ok(refused(list, one, combo), combo);
});
