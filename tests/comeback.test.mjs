import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { __TAURI__: { core: {} } };
const { openTurns, verdict, naps, awake, goOnText, heavy, sized } = await import('../ui/comeback.js'), { keysIn, veiled } = await import('../ui/keys.js'), { describe, isAuto } = await import('../ui/tasks.js');

const text = (t, auto) => ({ text: t, auto, blocks: [{ type: 'text', text: t }] });
test('running turns and waiting messages are kept', () => {
  const s = (more) => ({ id: 'a', busy: false, empty: false, queue: [], asks: new Map(), ...more }), mark = (x) => x.id;
  assert.deepEqual(openTurns([s(), s({ busy: true, helperOf: 'x' })], mark), []);
  assert.deepEqual(openTurns([s({ busy: true, comebacks: 1, queue: [text('next'), text('robot', true), { text: 'pic', blocks: [{ type: 'image' }] }] }), s({ id: 'b', queue: [text('held')] })], mark),
    [{ mark: 'a', busy: true, asks: false, chain: 1, queue: ['next'] }, { mark: 'b', busy: false, asks: false, chain: 0, queue: ['held'] }]);
});
test('only fresh turns that wait for nobody go on by themselves', () => {
  const turn = { busy: true, asks: false, chain: 0 };
  assert.equal(verdict(turn, 60_000), 'go');
  assert.equal(verdict({ ...turn, asks: true }, 0), 'ask');
  assert.equal(verdict({ ...turn, chain: 3 }, 0), 'ask');
  assert.equal(verdict(turn, 86_400_000), 'ask');
  assert.equal(verdict({ busy: false }, 0), 'queue');
  assert.ok(isAuto(goOnText())); assert.match(describe(goOnText()), /Continuing where it stopped/);
});
test('naps end in the future, and who is needed wakes early', () => {
  for (const day of [21, 22, 23, 24, 25, 26, 27]) for (const hour of [1, 12, 20]) { const now = new Date(2026, 11, day, hour); for (const [name, at] of naps(now)) assert.ok(at === null || at > now.getTime(), name); assert.equal(new Date(naps(now).find(([n]) => n === 'Next week')[1]).getDay(), 1); }
  assert.deepEqual(awake({ a: 5, b: 50, c: null, d: null }, (m) => m === 'd', 10), { over: ['a', 'd'], rest: { b: 50, c: null } });
});
test('keys are told from other text', () => {
  const git = `ghp_${'a1'.repeat(18)}`, google = `AIza${'x'.repeat(35)}`;
  assert.deepEqual(keysIn(`use this\n${git}\nGOOGLE="${google}"`), { keys: [{ name: 'GITHUB_TOKEN', value: git }, { name: 'GOOGLE', value: google }], rest: 'use this' });
  assert.deepEqual(keysIn('export MY_SECRET=abcd1234efgh5678ijkl').keys, [{ name: 'MY_SECRET', value: 'abcd1234efgh5678ijkl' }]);
  assert.deepEqual(keysIn(`${git}\nghp_${'b2'.repeat(18)}`).keys.map((k) => k.name), ['GITHUB_TOKEN', 'GITHUB_TOKEN_2']);
  for (const plain of ['const token = getToken();', 'API_KEY=your-api-key-here', 'PASSWORD: process.env.PASSWORD', `VITE_API_KEY=${git}`, `see ${git} in the log`, 'a\nb', 'https://example.com/?key=1']) assert.deepEqual(keysIn(plain), { keys: [], rest: plain });
  assert.ok(!veiled(git).includes(git.slice(6, -3)));
});

test('a message the agent does not have yet is kept with what it takes to send it', () => {
  const s = { id: 'a', cwd: 'D:/x', busy: true, empty: false, queue: [], asks: new Map(), unsent: 'hello' };
  assert.deepEqual(openTurns([s], (x) => x.id, () => 'devin'), [{ mark: 'a', busy: true, asks: false, chain: 0, queue: [], unsent: 'hello', cwd: 'D:/x', agent: 'devin' }]);
});

test('a summary is only offered for long conversations nobody used for a while', () => {
  const now = 10_000_000, hour = 3600_000;
  assert.ok(heavy({ used: 200_000, at: now - hour }, now));
  assert.ok(!heavy({ used: 200_000, at: now - 1000 }, now) && !heavy({ used: 90_000, at: 0 }, now) && !heavy(undefined, now));
  assert.deepEqual(sized({ a: { at: 1 }, b: { at: 2 } }, 'c', { at: 3 }, 2), { c: { at: 3 }, b: { at: 2 } });
});
