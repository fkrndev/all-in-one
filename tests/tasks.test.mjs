import test from 'node:test';
import assert from 'node:assert/strict';
import { track, end, ended, failed, report, describe, isAuto, AUTO, resume, wakesItself } from '../ui/tasks.js';

const bg = (id, extra = {}) => ({ toolCallId: `call-${id}`, status: 'completed', rawInput: { command: `run ${id}` }, _meta: { 'cognition.ai/backgroundShellId': id, ...extra } });

test('a background command runs until its exit arrives', () => {
  const tasks = new Map();
  track(tasks, { toolCallId: 'x', status: 'completed', rawInput: { command: 'ls' }, _meta: { terminal_exit: { exit_code: 0 } } }, true, 1);
  assert.equal(tasks.size, 0);
  track(tasks, bg('a'), true, 10);
  track(tasks, bg('b'), true, 20);
  track(tasks, bg('a'), true, 30);
  assert.deepEqual([...tasks.values()].map((t) => [t.command, t.start, t.end]), [['run a', 10, null], ['run b', 20, null]]);
  track(tasks, { toolCallId: 'call-a', _meta: { terminal_exit: { exit_code: 3 } } }, true, 40);
  assert.deepEqual([tasks.get('a').end, tasks.get('a').code, tasks.get('b').end], [40, 3, null]);
});

test('killed and replayed commands are finished', () => {
  const tasks = new Map();
  track(tasks, bg('a'), true, 10);
  track(tasks, { ...bg('a', { 'cognition.ai/kill': true }), toolCallId: 'other' }, true, 15);
  assert.equal(tasks.get('a').end, 15);
  track(tasks, bg('old'), false, 5);
  assert.equal(tasks.get('old').end, 5);
});

test('the automatic report carries the result and reads back as one line', () => {
  const text = report([{ id: '72c36c', command: 'npm run build', code: 2, output: Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') }, { id: 'b', command: 'x', code: null, output: '' }]);
  assert.ok(text.startsWith(AUTO) && text.includes('line 49') && !text.includes('line 29\n') && text.includes('It printed nothing.'));
  assert.equal(describe(text), 'Background tasks finished: npm run build (exit 2), x (exit unknown)');
  const helper = report([{ kind: 'agent', id: 'a1', command: 'Count files', code: 0, output: '2 files' }]);
  assert.ok(helper.includes('2 files'));
  assert.equal(describe(helper), 'Background task finished: Count files (subagent finished)');
  assert.ok(isAuto(text) && isAuto('[Automatic message from Duet] A background command') && !isAuto('[Automatic'));
  assert.ok(report([{ id: 'a', command: 'y', code: 0, output: 'z'.repeat(9999) }]).length < 2500);
});

test('a cut-off answer is continued, more firmly when it keeps happening', () => {
  assert.ok(isAuto(resume(1)) && /smaller steps/.test(resume(1)) && /several times in a row/.test(resume(2)));
  assert.match(describe(resume(2)), /cut off at the output limit/);
  assert.match(describe(resume(1, 'max_turn_requests')), /step limit/);
});

test('only newer Devin versions wake up by themselves', () => {
  for (const [v, yes] of [['3000.17.16', false], ['3000.18.1', false], ['3000.18.2', true], ['3000.19.0', true], ['3001.0.0', true], [null, false], ['x', false]]) assert.equal(wakesItself(v), yes, String(v));
});

test('a reused shell id starts a new task, but reading its output does not', () => {
  const tasks = new Map(), start = (call) => ({ toolCallId: call, rawInput: { command: call }, _meta: { 'cognition.ai/background': true, 'cognition.ai/backgroundShellId': 'x' } });
  track(tasks, start('one'), true, 1);
  track(tasks, { toolCallId: 'one', status: 'completed', _meta: { terminal_exit: { exit_code: 0 } } }, true, 2);
  track(tasks, { toolCallId: 'read', _meta: { 'cognition.ai/backgroundShellId': 'x' } }, true, 3);
  assert.equal(tasks.size, 1);
  track(tasks, start('two'), true, 4);
  assert.deepEqual([...tasks.values()].map((t) => [t.command, t.end]), [['one', 2], ['two', null]]);
});

test('failed counts what went wrong, not what the user stopped, and the latest comes first', () => {
  const tasks = new Map(), exit = (id, code) => ({ toolCallId: `call-${id}`, _meta: { terminal_exit: { exit_code: code } } });
  for (const id of ['good', 'wrong', 'stopped']) assert.equal(track(tasks, bg(id), true, 1), true);
  assert.equal(track(tasks, bg('good'), true, 2), false);
  tasks.get('stopped').stopped = true;
  track(tasks, exit('wrong', 1), true, 5); track(tasks, exit('stopped', 137), true, 6); track(tasks, exit('good', 0), true, 7);
  const list = ended([...tasks.values()]);
  assert.deepEqual(list.map((t) => t.id), ['good', 'stopped', 'wrong']);
  assert.deepEqual(list.filter(failed).map((t) => t.id), ['wrong']);
  assert.equal(end(tasks.get('good')), false);
});

test('a command of a subagent remembers whose it is', () => {
  const tasks = new Map();
  track(tasks, bg('a'), true, 1, 'helper');
  assert.equal(tasks.get('a').owner, 'helper');
});
