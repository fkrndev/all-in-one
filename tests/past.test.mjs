import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, past } from '../ui/past.js';

const user = (text, id) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text }, ...(id ? { _meta: { 'cognition.ai/clientMessageId': id } } : {}) }), agent = (text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }), said = (list) => list.map((u) => u.content.text);

test('turns start at user messages, and streamed pieces become one', async () => {
  const p = past();
  p.add(agent('before'));
  for (const u of [user('one', 'a'), user('attachment', 'a'), agent('an'), agent('swer')]) p.add(u);
  p.seal();
  for (const u of [user('two', 'b'), user('three', 'c'), agent('x')]) p.add(u);
  assert.equal(p.count, 3);
  assert.deepEqual([said(await p.read(0, 1)), said(await p.read(1, 2)), said(await p.read(2, 4))], [['before'], ['one', 'attachment', 'answer'], ['two', 'three', 'x']]);
  // What arrives after its turn was put away still belongs to it.
  p.seal(); p.add(agent('follow')); p.seal();
  assert.deepEqual(said(await p.read(3, 4)), ['three', 'x', 'follow']);
});

test('the same words sent twice are two turns', () => {
  const p = past();
  for (const u of [user('again'), agent('ok'), user('again'), agent('ok')]) p.add(u);
  assert.equal(p.count, 2);
});

test('tool updates are merged', () => {
  const known = new Map();
  merge(known, { toolCallId: 't', title: 'Edit', kind: 'edit', status: 'pending' });
  assert.deepEqual(merge(known, { toolCallId: 't', status: 'completed', title: null }), { title: 'Edit', kind: 'edit', status: 'completed' });
});
