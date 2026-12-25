// Messages from the user to a subagent, passed on by the main agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { messenger } from '../ui/messenger.js';
import { trackAgent } from '../ui/subagents.js';
import { describe, isAuto } from '../ui/tasks.js';

const M = 'cognition.ai/', mark = (name, value) => ({ _meta: { [`${M}${name}`]: value } }), tick = () => new Promise(setImmediate);
const setup = (claude) => {
  const s = { agents: new Map(), busy: false }, sent = [];
  const post = messenger({ claude: () => claude, free: () => !s.busy, changed() {}, deliver: (_, text) => { s.busy = true; return new Promise((over) => sent.push({ text, over: () => { s.busy = false; over(); } })); } });
  return { s, sent, post };
};

test('Claude passes a message on while its subagent works', async () => {
  const { s, sent, post } = setup(true);
  const a = trackAgent(s.agents, mark('subagent_started', { agentId: 't1', title: 'Count\nfiles', isBackground: true }), true, 1);
  assert.equal(post.can(s, a), false, 'its task ID is not known yet'); trackAgent(s.agents, mark('subagent_task', { agentId: 't1', taskId: 'x9', isBackground: true }), true, 1); assert.equal(post.can(s, a), true);
  assert.equal(post.send(s, a, '  '), false); post.send(s, a, ' Also count folders ');
  assert.ok(isAuto(sent[0].text) && /SendMessage to x9/.test(sent[0].text) && /\nMessage:\nAlso count folders$/.test(sent[0].text)); assert.equal(describe(sent[0].text), 'Passing your message on to “Count files”.');
  post.send(s, a, 'two'); post.send(s, a, 'three'); assert.deepEqual(a.outbox.map((m) => m.state), ['passing', 'waiting', 'waiting']);
  const got = trackAgent(s.agents, mark('subagent_message', { agentId: 'x9', taskId: 'x9', message: 'Also count folders' }), true, 2); assert.equal(got, a); assert.equal(got.news.said, 'Also count folders'); assert.equal(a.end, null); post.arrived(a); assert.equal(a.outbox.length, 2);
  sent[0].over(); await tick(); assert.match(sent[1].text, /Message:\ntwo\n\nthree$/); sent[1].over(); await tick(); assert.deepEqual(a.outbox.map((m) => m.state), ['failed', 'failed'], 'the main agent did not do it');
  post.drop(a, a.outbox[0]); post.again(s, a, a.outbox[0]); assert.match(sent[2].text, /Message:\nthree$/);
});

test('Claude wakes a subagent that was done, under the ID of its task', () => {
  const agents = new Map();
  trackAgent(agents, mark('subagent_started', { agentId: 't1', title: 'Count files' }), true, 1); trackAgent(agents, mark('subagent_task', { agentId: 't1', taskId: 'x9', isBackground: false }), true, 1); trackAgent(agents, mark('subagent_completed', { agentId: 't1', success: true, summary: 'two' }), true, 5);
  const a = trackAgent(agents, mark('subagent_task', { agentId: 'message-1', taskId: 'x9', isBackground: true }), true, 9); assert.equal(agents.size, 1); assert.deepEqual([a.end, a.start, a.summary, a.background, a.command], [null, 9, '', true, 'Count files']);
  trackAgent(agents, mark('subagent_completed', { agentId: 'message-1', taskId: 'x9', success: true, summary: 'three' }), true, 12); assert.deepEqual([agents.size, a.end, a.summary], [1, 12, 'three']);
  assert.deepEqual(trackAgent(agents, mark('subagent_message', { agentId: 'z', taskId: 'z', message: 'x' }), true), {}); assert.equal(agents.size, 1);
});

test('a message for a subagent of Devin waits until it is done', async () => {
  const { s, sent, post } = setup(false);
  const a = trackAgent(s.agents, mark('subagent_started', { agentId: 'd1', title: 'Count files', task: 'Count', isBackground: true }), true, 1);
  post.send(s, a, 'And folders?'); assert.equal(sent.length, 0); assert.equal(post.waits(s, a), 'subagent');
  trackAgent(s.agents, mark('subagent_completed', { agentId: 'd1', success: true, summary: 'two' }), true, 5); post.look(s); assert.match(sent[0].text, /run_subagent with resume set to d1/);
  trackAgent(s.agents, mark('subagent_started', { agentId: 'd1', title: 'Count files', task: 'And folders?', isBackground: false }), true, 7); assert.deepEqual([a.news, a.task, a.end, a.summary, a.command], [{ said: 'And folders?', before: 'two' }, 'Count', null, '', 'Count files']); post.arrived(a); sent[0].over(); await tick(); assert.equal(a.outbox.length, 0);
  for (const no of [{ cancel() {} }, { helper: {} }, { parent: 'x' }]) assert.equal(post.can(s, { ...a, ...no }), false);
});
