import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
const { matching, messages } = await import('../ui/find.js');
const { past } = await import('../ui/past.js');
const user = (text) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } }), agent = (text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }), tool = { sessionUpdate: 'tool_call', toolCallId: 't' };

test('messages in order, with their turn', () => {
  const list = messages([[], [user('fix the login'), agent('I look.'), tool, agent('Login **works** again')], [user('thanks')]]);
  assert.deepEqual(list.map((m) => [m.n, m.user, m.exact]), [[1, true, 'fix the login'], [1, false, 'I look.'], [1, false, 'Login **works** again'], [2, true, 'thanks']]);
});
test('found as it looks, whoever said it', () => {
  const list = messages([[], [user('fix the LOGIN'), agent('Login **works** again, see [the page](https://x.y)')]]);
  assert.equal(matching(list, 'login').length, 2);
  assert.equal(matching(list, 'login works').length, 1);
  assert.equal(matching(list, 'see the page').length, 1);
  assert.deepEqual([matching(list, 'login', 'user').length, matching(list, 'login', 'agent').length, matching(list, 'nowhere').length, matching(list, '  ').length], [1, 1, 0, 0]);
});
test('times are added to a repeated conversation', async () => {
  const h = past(), mark = (id) => ({ _meta: { 'cognition.ai/clientMessageId': id } });
  for (const u of [{ ...user('a'), ...mark('1') }, agent('b'), agent('c'), { ...user('d'), ...mark('2') }, agent('e')]) h.add(u);
  h.stamp({ 1: [10, 20] });
  assert.deepEqual((await h.read(0, Infinity)).map((u) => u.at ?? null), [10, 20, null, null]);
  h.add({ ...agent('f'), at: 30 });
  assert.equal((await h.read(2, 3)).at(-1).at, 30);
});
