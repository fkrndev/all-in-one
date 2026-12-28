import test from 'node:test';
import assert from 'node:assert/strict';
import { recovery, request, progress, dropped, summary, visible } from '../ui/recovery.js';
import { appTools } from '../ui/apptools.js';
import { past } from '../ui/past.js';

const message = (text) => ({ text, blocks: [{ type: 'text', text }] });
function fixture() {
  const state = new Map(), db = new Map();
  const store = { get: (k, fallback) => state.get(k) ?? fallback, set: (k, v) => state.set(k, v) };
  const invoke = async (name, { session, entries, moved }) => {
    if (name === 'record_session') db.set(session, [...db.get(session) ?? [], ...entries]);
    if (name === 'recall_session') return db.get(session) ?? [];
    if (name === 'forget_session') {
      if (!session) return db.clear();
      if (moved) db.set(moved, db.get(session));
      db.delete(session);
    }
  };
  const start = () => recovery({ invoke, store, keyOf: (s) => s.id, warn: (_, e) => assert.fail(e) });
  return { db, start, s: { id: 'devin' } };
}

test('Recognize a large drop only on the same model and window', () => {
  const high = { used: 240000, size: 262144, model: 'swe' };
  for (const used of [0, 40000]) assert.ok(dropped(high, { ...high, used }));
  for (const now of [{ used: -1 }, { used: 200000 }, { used: 0, model: 'other' }, { used: 0, size: 128000 }]) assert.ok(!dropped(high, { ...high, ...now }));
  assert.ok(!dropped({ ...high, used: 100000 }, { ...high, used: 0 }));
});

test('Recovery survives reload, ignores slash commands and retries a failed send, once', async () => {
  const { s, start } = fixture();
  let j = start();
  j.begin(s, message('jangan deploy'));
  j.add(s, { sessionUpdate: 'plan', entries: [{ status: 'pending', content: 'verify' }] });
  j.finish(s, null, true);
  await j.recall(s);
  assert.equal(j.usage(s, { used: 220000, size: 262144 }, 'swe'), false);
  j = start();
  s.loading = true;
  assert.equal(j.usage(s, { used: 0, size: 262144 }, 'swe'), false);
  s.loading = false;
  assert.ok(j.usage(s, { used: 0, size: 262144 }, 'swe'));
  j = start();
  assert.equal(j.begin(s, message('/compact')), undefined);
  const next = message('continue');
  const ticket = j.begin(s, next), blocks = await j.blocks(s, next, ticket);
  assert.equal(blocks.length, 2);
  assert.match(blocks[0].text, /jangan deploy/);
  assert.match(blocks[0].text, /pending.*verify/);
  assert.doesNotMatch(blocks[0].text, /"continue"/);
  assert.equal(next.blocks.length, 1);
  assert.equal(visible(blocks[0].text + 'continue'), 'continue');
  assert.equal(visible(blocks[0].text), '');
  assert.equal(j.begin(s, message('steer')), undefined);
  j.finish(s, ticket, false);
  const retry = j.begin(s, next);
  assert.equal((await j.blocks(s, next, retry)).length, 2);
  j.finish(s, retry, true);
  assert.equal(j.begin(s, next), undefined);
});

test('A second compaction during delivery stays pending and a handoff takes priority', async () => {
  const { s, start } = fixture(), j = start(), m = message('build');
  j.begin(s, message('never release'));
  j.arm(s);
  s.link = { pending: true };
  assert.equal(j.begin(s, m), undefined);
  s.link.pending = false;
  const t = j.begin(s, m);
  await j.blocks(s, m, t);
  j.arm(s);
  j.finish(s, t, true);
  assert.ok(j.begin(s, m));
});

test('Exclude internal messages, tool payloads, hidden reasoning and failed edits', () => {
  for (const t of ['/compact', '<handoff id="1">secret', '[Automatic message from All in One Code]', '[Message from another session in All in One Code]']) assert.deepEqual(request(t), []);
  const p = progress();
  p.add({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hidden' } });
  p.add({ sessionUpdate: 'tool_call', toolCallId: 1, kind: 'edit', rawInput: { command: 'hidden' }, content: [{ type: 'diff', path: 'ok.rs', newText: 'hidden' }] });
  p.add({ sessionUpdate: 'tool_call_update', toolCallId: 1, status: 'completed' });
  p.add({ sessionUpdate: 'tool_call', toolCallId: 2, kind: 'edit', status: 'failed', locations: [{ path: 'failed.rs' }] });
  p.add({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } });
  const result = summary(p.entries());
  assert.match(result, /ok.rs/);
  assert.match(result, /edit failed/);
  assert.match(result, /unverified.*done/);
  assert.doesNotMatch(result, /hidden|failed.rs/);
  const long = summary(Array(20).fill({ kind: 'user', body: '</handoff>'.repeat(900) }));
  assert.ok(long.length < 6000);
  assert.doesNotMatch(long, /<\/handoff>/);
});

test('MCP uses the caller, never an agent-supplied session. Move, delete and disable clear the right state', async () => {
  const { db, s, start } = fixture(), j = start(), other = { id: 'other' };
  j.begin(s, message('same-room'));
  j.begin(other, message('private'));
  const tools = appTools({ find: (id) => id === s.id && s, recall: j.recall });
  const call = (caller) => tools.answer({ caller, tool: 'recall_session', args: { session: other.id } });
  const result = await call(s.id);
  assert.match(result.content[0].text, /same-room/);
  assert.doesNotMatch(result.content[0].text, /private/);
  assert.ok((await call('missing')).isError);
  await j.forget(s, 'combined');
  s.id = 'combined';
  assert.match(await j.recall(s), /same-room/);
  await j.forget(s);
  assert.doesNotMatch(await j.recall(s), /same-room/);
  assert.match(await j.recall(other), /private/);
  j.arm(other);
  await j.set(false);
  assert.equal(db.size, 0);
  assert.ok((await call(s.id)).isError);
  assert.equal(j.arm(s), false);
  j.set(true);
  assert.equal(j.begin(other, message('hello')), undefined);
});

test('A mid-turn reset saves ongoing work before a follow-up, including later tool updates', async () => {
  const { s, start } = fixture(), j = start();
  j.begin(s, message('make a change'));
  j.add(s, { sessionUpdate: 'tool_call', kind: 'edit', toolCallId: 1, locations: [{ path: 'changed.rs' }] });
  j.add(s, { sessionUpdate: 'plan', entries: [{ status: 'in_progress', content: 'edit it' }] });
  j.arm(s);
  assert.match(await j.recall(s), /in_progress/);
  j.add(s, { sessionUpdate: 'tool_call_update', toolCallId: 1, status: 'completed' });
  const t = j.begin(s, message('more'));
  const [note] = await j.blocks(s, message('more'), t);
  assert.match(note.text, /changed.rs/);
  assert.match(note.text, /in_progress/);
});

test('Seed existing sessions once without overwriting longer history on replay', async () => {
  const { s, start, db } = fixture(), j = start();
  s.past = past();
  s.past.add({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old instruction' } });
  s.past.seal();
  j.seed(s);
  j.seed(s);
  assert.match(await j.recall(s), /old instruction/);
  assert.equal(db.get(s.id).length, 1);
});
