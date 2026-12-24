import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { arranged } = await import('../ui/sidebar.js');

test('sessions keep the places the user gave them, and later ones come on top', () => {
  const list = ['new', 'a', 'b', 'c'].map((id) => ({ id })), ids = (order) => arranged(list, order).map((s) => s.id).join();
  assert.equal(ids(undefined), 'new,a,b,c');
  assert.equal(ids(['c', 'a', 'gone', 'b']), 'new,c,a,b');
  assert.equal(arranged([{ id: 'x', link: { id: 'both' } }, { id: 'y' }], ['y', 'both']).map((s) => s.id).join(), 'y,x');
});
