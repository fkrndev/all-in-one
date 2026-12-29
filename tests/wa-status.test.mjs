import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= { __TAURI__: { core: {} } };
const { byPerson, colorOf, since, stay } = await import('../ui/wa-status.js');

test('updates are sorted by person, new ones first', () => {
  const x = (sender, at, seen, me = false) => ({ id: `${sender}${at}`, sender, name: sender, at, seen, me });
  const all = byPerson([x('ana', 1, true), x('budi', 2, true), x('ana', 3, false), x('zoe', 4, true), x('me', 5, true, true)]);
  assert.deepEqual([all.mine.length, all.fresh.map((p) => `${p.who}${p.items.length}`), all.seen.map((p) => p.who)], [1, ['ana2'], ['zoe', 'budi']]);
});
test('times, colors and how long a text stays', () => {
  const now = new Date(2026, 11, 29, 9, 0).getTime(), at = (d, h) => new Date(2026, 11, d, h, 5).getTime() / 1000;
  assert.deepEqual([since(at(29, 6), now), since(at(28, 21), now)], ['Today at 06:05', 'Yesterday at 21:05']);
  assert.deepEqual([colorOf(0xff00aa10), colorOf(null)], ['#00aa10', '#1e6e4f']);
  assert.ok(stay({ kind: 'text', text: 'x'.repeat(100) }) > stay({ kind: 'text', text: 'hi' }) && stay({ kind: 'text', text: 'x'.repeat(9999) }) === 12_000);
});
