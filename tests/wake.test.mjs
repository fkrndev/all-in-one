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
