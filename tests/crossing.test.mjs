import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
globalThis.document ??= { createElement: () => ({ append() {}, setAttribute() {} }) };
const { asText, crossing, relay, unrelay, HOPS } = await import('../ui/crossing.js');

const session = (id, more = {}) => ({ id, title: `Judul ${id}`, home: 'D:\\satu', updatedAt: new Date().toISOString(), options: [], asks: new Map(), ...more });

test('a relayed message can be told apart from the user’s own', () => {
  const text = relay({ title: 'Asal\n“x”', id: 'claude:1' }, 'baris satu\n\nbaris dua');
  assert.deepEqual(unrelay(text), { title: 'Asal “x”', id: 'claude:1', text: 'baris satu\n\nbaris dua' });
  assert.equal(unrelay('From: x\nSession id: y\n\nz'), null);
});

test('history becomes text, with steps in one line each', () => {
  const user = (t) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: t } }), agent = (t) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
  const text = asText([user('kerjakan'), agent('Baik'), agent(', mulai.'), { sessionUpdate: 'tool_call', toolCallId: 'a', kind: 'execute', rawInput: { command: 'npm test' } }, { sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'failed' }, agent('Gagal.')], 'Devin');
  assert.match(text, /^User: kerjakan\nDevin: Baik, mulai\.\n {2}\(ran npm test, failed\)\nDevin: Gagal\.$/);
  assert.ok(asText([user('x'.repeat(99))], 'Devin', 20).startsWith('(earlier part left out)'));
});

test('reading elsewhere and sending ask once, and chains of messages stop', async () => {
  const a = session('a'), b = session('b'), c = session('c', { home: 'D:\\dua' }), asked = [], sent = [];
  let yes = true;
  const x = crossing({ sessions: () => [a, b, c], find: (id) => (id === 'a' ? a : null), unasked: (s) => s.bypass, updates: async () => [], allow: async (from, to, what) => { asked.push(`${to.id} ${what}`); return yes; }, deliver: async (s, m) => sent.push([s.id, m.hops]), suggested() {} });
  const call = async (tool, args) => { const r = await x.answer({ caller: 'a', tool, args }); return { bad: Boolean(r.isError), text: r.content[0].text }; };
  const list = await call('list', {});
  assert.ok(list.text.includes('Judul b') && list.text.includes('in dua') && !/^- id a:/m.test(list.text));
  assert.ok(!(await call('read', { session: 'b' })).bad && !asked.length);
  await call('read', { session: 'c' }); await call('read', { session: 'c' });
  assert.deepEqual(asked, ['c read']);
  await call('send', { session: 'b', message: 'halo' }); await call('send', { session: 'b', message: 'lagi' });
  assert.deepEqual([asked.length, sent], [2, [['b', 1], ['b', 1]]]);
  yes = false;
  assert.ok((await call('send', { session: 'c', message: 'x' })).bad && sent.length === 2);
  a.hops = HOPS;
  assert.match((await call('send', { session: 'b', message: 'x' })).text, /without the user/);
  assert.ok((await call('send', { session: 'a', message: 'x' })).bad && (await x.answer({ caller: 'lain', tool: 'list' })).isError);
});
