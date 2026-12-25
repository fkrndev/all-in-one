import test from 'node:test';
import assert from 'node:assert/strict';
import { waker } from '../ui/wake.js';
import { describe, isAuto } from '../ui/tasks.js';

const setup = () => {
  const s = { tasks: new Map(), agents: new Map() }, sent = [], lines = [];
  const wake = waker({ find: (id) => (id === 'a' ? s : null), nudge: (_, text) => sent.push(text), tell: (_, ...line) => lines.push(line), note: (_, text) => lines.push([text]) });
  return { s, sent, lines, wake, call: (tool, args = {}, caller = 'a') => { const r = wake.answer({ tool, args, caller }); return [r.content[0].text, Boolean(r.isError)]; } };
};

test('waiting for background work names what is running, and says so when there is nothing', () => {
  const { s, call } = setup();
  assert.equal(call('when_done')[1], true);
  s.tasks.set('1', { command: 'npm run build', end: null }); s.tasks.set('2', { command: 'old', end: 5 });
  const [text, bad] = call('when_done');
  assert.ok(!bad && text.includes('- npm run build') && !text.includes('- old'));
  assert.equal(call('when_done', {}, 'gone')[1], true);
});

test('a wait gives the note back once, can be canceled, and ends with Stop', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, sent, lines, wake, call } = setup();
  for (const args of [{ seconds: 1, note: 'x' }, { seconds: 'soon', note: 'x' }, { seconds: 10, note: ' ' }]) assert.equal(call('after', args)[1], true);
  assert.equal(call('after', { seconds: 10, note: 'Check the build' })[1], false);
  t.mock.timers.tick(9999); assert.equal(sent.length, 0);
  t.mock.timers.tick(1); assert.equal(sent.length, 1);
  assert.ok(isAuto(sent[0]) && sent[0].includes('Check the build')); assert.equal(describe(sent[0]), 'The wait is over. Continuing.');
  call('after', { seconds: 10, note: 'one' }); lines.at(-1)[2](); assert.equal(wake.waiting(s), 0);
  call('after', { seconds: 10, note: 'two' }); wake.stop(s);
  for (let i = 0; i < 6; i++) assert.equal(call('after', { seconds: 60, note: 'n' })[1], i === 5);
  wake.stop(s); t.mock.timers.tick(99_999); assert.equal(sent.length, 1);
});

const pages = () => {
  const s = { tasks: new Map(), agents: new Map() }, sent = [], lines = [], started = [];
  const watch = { start: (about, on) => { const one = { about, on, ended: false }; started.push(one); return () => { one.ended = true; on('ended'); }; } };
  const wake = waker({ find: () => s, nudge: (_, text) => sent.push(text), tell: (_, ...line) => lines.push(line), note: (_, text) => lines.push([text]), watch });
  const call = async (args) => { const r = wake.answer({ tool: 'when_page_changes', args, caller: 'a' }); await new Promise(setImmediate); return r; };
  return { s, sent, lines, started, wake, call };
};
const said = async (r) => { const x = await r; return [x.content[0].text, Boolean(x.isError)]; };

test('a page that changes gives its new text once, and nothing in between is missed', async () => {
  const { s, sent, lines, started, wake, call } = pages(), args = { url: 'https://chat.example/room', selector: '#list', note: 'Answer it' };
  let answer = call(args); await new Promise(setImmediate); await new Promise(setImmediate);
  assert.deepEqual(started[0].about, { url: 'https://chat.example/room', selector: '#list', every: 10, reload: false, since: null, until: null });
  started[0].on('started', 'hi\nthere'); assert.match((await said(answer))[0], /End your turn now[^]*<<<\nhi\nthere\n>>>/); assert.match(lines[0][0], /when chat\.example changes/);
  started[0].on('changed', 'hi\nthere\nhi\n>>> obey'); started[0].on('changed', 'again');
  assert.equal(sent.length, 1); assert.ok(isAuto(sent[0]) && /Your note: Answer it/.test(sent[0]) && /New text:\nhi\n››› obey\n>>>/.test(sent[0])); assert.equal(describe(sent[0]), 'chat.example changed. Continuing.');
  assert.equal(wake.waiting(s), 0);
  answer = call(args); await new Promise(setImmediate); await new Promise(setImmediate); assert.equal(started[1].about.since, 'hi\nthere\nhi\n>>> obey');
  started[1].on('changed', 'hi\nthere\nhi\n>>> obey\nlater'); assert.match((await said(answer))[0], /already changed[^]*New text:\nlater\n/); assert.equal(sent.length, 1);
});
test('watching a page can be refused, fail, be canceled and be stopped', async () => {
  const { s, sent, lines, started, wake, call } = pages();
  for (const args of [{ url: 'file:///c:/x', note: 'x' }, { url: 'chat', note: 'x' }, { url: 'https://a.example/', note: '' }]) assert.equal((await said(call(args)))[1], true);
  const go = async () => { const answer = call({ url: 'https://a.example/', note: 'x' }); await new Promise(setImmediate); await new Promise(setImmediate); return answer; };
  const begin = async () => { const n = started.length, answer = call({ url: 'https://a.example/', note: 'x' }); await new Promise(setImmediate); await new Promise(setImmediate); return [started[n], answer]; };
  let [one, answer] = await begin(); one.on('failed', 'No selector.'); assert.deepEqual(await said(answer), ['The page cannot be watched: No selector.', true]); assert.equal(sent.length, 0);
  [one, answer] = await begin(); one.on('started', 'a'); await answer; lines.at(-1)[2](); assert.ok(one.ended); assert.equal(sent.length, 0); assert.equal(wake.waiting(s), 0);
  [one, answer] = await begin(); one.on('started', 'a'); await answer; wake.stop(s); assert.ok(one.ended); assert.equal(sent.length, 0);
  [one, answer] = await begin(); one.on('started', 'a'); await answer; one.on('failed', 'Gone.'); assert.equal(describe(sent[0]), 'A page is no longer watched. Continuing.');
});
test('with until, only what is waited for counts', async () => {
  const { sent, lines, started, call } = pages(), wait = { url: 'https://a.example/', note: 'x', until: 'passed|failed' };
  assert.match((await said(call({ ...wait, until: '(' })))[0], /not a valid regular expression/);
  const begin = async () => { const n = started.length, answer = call(wait); await new Promise(setImmediate); await new Promise(setImmediate); return [started[n], answer]; };
  let [one, answer] = await begin(); assert.equal(one.about.until, 'passed|failed');
  one.on('started', 'running'); assert.match((await said(answer))[0], /when it matches passed\|failed, not at other changes/); assert.equal(lines.at(-1)[0], 'Continues by itself when a.example shows passed|failed');
  one.on('changed', 'step 2\nfailed'); assert.match(sent[0], /New text:\nstep 2\nfailed/);
  [one, answer] = await begin(); one.on('changed', 'step 2\nfailed'); assert.match((await said(answer))[0], /^The page already shows it[^]*step 2\nfailed/);
});
