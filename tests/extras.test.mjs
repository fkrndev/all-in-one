// The message box, the board, services and updates of this app.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
const { formatted, nextItem } = await import('../ui/composer.js');
const { column } = await import('../ui/board.js');
const { sorted } = await import('../ui/services.js');
const { newer, selfUpdate } = await import('../ui/selfupdate.js');

test('Shift+Enter goes on with a list, and leaves it at an empty item', () => {
  assert.deepEqual(nextItem('1. one'), { add: '\n2. ' }); assert.deepEqual(nextItem('  9) x'), { add: '\n  10) ' }); assert.deepEqual(nextItem('- a'), { add: '\n- ' });
  assert.deepEqual(nextItem('2. '), { drop: 3 }); for (const no of ['hello', '1.5 kg', '', '2026 was']) assert.equal(nextItem(no), null);
});
test('only text written as Markdown is shown as such', () => {
  for (const yes of ['# Title\ntext', '```js\nx\n```', '- a\n- b', '1. a\n2. b', '| a | b |\n|---|---|', 'some **bold** word']) assert.ok(formatted(yes), yes);
  for (const no of ['hello', 'a * b * c', '- one', 'C# is\nfine', '2 * 3']) assert.ok(!formatted(no), no);
});
test('the board puts what needs the user first', () => {
  const now = Date.parse('2026-01-02T00:00:00Z'), s = (more) => ({ asks: new Map(), busy: false, unread: false, updatedAt: '2025-01-01T00:00:00Z', ...more });
  assert.equal(column(s({ asks: new Map([[1, 1]]), busy: true }), 2, now), 'asks'); assert.equal(column(s({ busy: true }), 2, now), 'busy'); assert.equal(column(s(), 1, now), 'behind'); assert.equal(column(s({ unread: true }), 0, now), 'done'); assert.equal(column(s({ updatedAt: '2026-01-01T12:00:00Z' }), 0, now), 'done'); assert.equal(column(s(), 0, now), null);
  assert.deepEqual(sorted([{ name: 'b', on: false }, { name: 'c', on: true }, { name: 'a', on: false }]).map((x) => x.name), ['c', 'a', 'b']);
});
test('an update waits until the agents are done', async (t) => {
  assert.ok(newer('0.1.10', '0.1.9') && newer('1.0.0', '0.9.9') && !newer('0.1.5', '0.1.5') && !newer('0.1.4', '0.1.5'));
  t.mock.timers.enable({ apis: ['setInterval'] });
  let rest = false, left = 0; const calls = [], u = selfUpdate({ version: async () => '0.1.5', rest: () => rest, leave: () => left++, changed() {}, every: 1000, invoke: async (name, args) => { calls.push(name); return { app_newest: '0.1.6', app_download: 'x.exe' }[name]; } });
  await u.start(); assert.equal(calls.length, 0); await u.check(); assert.equal(u.state().phase, 'found'); await u.start(); assert.equal(u.state().phase, 'waiting'); t.mock.timers.tick(5000); assert.ok(!calls.includes('app_install'));
  u.cancel(); rest = true; t.mock.timers.tick(5000); assert.ok(!calls.includes('app_install')); rest = false; await u.start(); rest = true; t.mock.timers.tick(1000); assert.deepEqual([calls.at(-1), left, u.state().phase], ['app_install', 1, 'installing']);
});
