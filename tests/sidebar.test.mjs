import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { arranged, before, isActive, nested } = await import('../ui/sidebar.js');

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

test('forks stand under their session, can be folded away, and never get lost', () => {
  const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })), look = (...args) => nested(...args).map((x) => `${x.s.id}${x.depth}${x.folded ? '-' : ''}`).join(' ');
  const parents = { b: 'a', c: 'b', d: 'gone', e: 'a' };
  assert.equal(look([c, b, d, a, e], parents), 'd0 a0 b1 c2 e1');
  assert.equal(look([c, b, d, a, e], parents, new Set(['a'])), 'd0 a0-'); assert.equal(look([c, b, d, a, e], parents, new Set(['a']), c), 'd0 a0 b1 c2 e1', 'the open one stays in sight');
  assert.deepEqual(nested([c, b, a], parents)[0].kids.map((k) => k.id), ['b', 'c']);
  assert.equal(look([a, b], { a: 'b', b: 'a' }).length, 5, 'a circle'); assert.equal(look([a], { a: 'a' }), 'a0');
});
test('a session is put before another one, or at the end', () => {
  const go = (id, target) => before(['a', 'b', 'c'], id, target).join('');
  assert.deepEqual([go('c', 'a'), go('a', 'c'), go('a'), go('b', 'b'), go('b', 'gone')], ['cab', 'bac', 'bca', 'abc', 'acb']);
});
