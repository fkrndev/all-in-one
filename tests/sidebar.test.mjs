import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { arranged, isActive } = await import('../ui/sidebar.js');

test('sessions keep the places the user gave them, and later ones come on top', () => {
  const list = ['new', 'a', 'b', 'c'].map((id) => ({ id })), ids = (order) => arranged(list, order).map((s) => s.id).join();
  assert.equal(ids(undefined), 'new,a,b,c');
  assert.equal(ids(['c', 'a', 'gone', 'b']), 'new,c,a,b');
  assert.equal(arranged([{ id: 'x', link: { id: 'both' } }, { id: 'y' }], ['y', 'both']).map((s) => s.id).join(), 'y,x');
});

test('active sessions leave by themselves after a day, or when the user says so', () => {
  const now = Date.parse('2026-01-02T12:00:00.000Z'), at = (updatedAt) => ({ id: 'a', updatedAt }), early = '2026-01-02T01:00:00.000Z', old = '2026-01-01T11:00:00.000Z';
  assert.equal(isActive(at(early), '', {}, now), true);
  assert.equal(isActive(at(old), '', {}, now), false);
  assert.equal(isActive(at(null), '', {}, now), false);
  for (const state of ['busy', 'asks', 'unread']) assert.equal(isActive(at(old), state, { a: old }, now), true);
  assert.equal(isActive(at(early), '', { a: early }, now), false);
  assert.equal(isActive(at('2026-01-02T02:00:00.000Z'), '', { a: early }, now), true, 'used again');
});
