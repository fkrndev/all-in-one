import test from 'node:test';
import assert from 'node:assert/strict';
import { chatWatch } from '../ui/chat-watch.js';

const tick = () => new Promise((r) => setTimeout(r, 15));
const rule = { chat: 'contact', mode: 'reply', reply: 'Back later', contains: 'hello' };
function fixture(t, changes = {}) {
  const agent = { id: 'muse', name: 'Muse' }, s = { agent }, sent = [], alerts = [];
  let latest, time = 2000000;
  const chat = '123@s.whatsapp.net';
  const watch = chatWatch({
    online: () => true, owner: (session) => session.agent,
    read: async (what) => what === 'find' ? { chat, name: 'Contact' } : { chat, messages: [latest] },
    act: async (action, args) => sent.push({ action, ...args }),
    approve: async () => true, alert: (...args) => alerts.push(args), offer() {}, note() {}, changed() {},
    now: () => time, delay: 1, ...changes,
  });
  t.after(() => watch.stop());
  const emit = (id, extra = {}) => watch.message(latest = { id, chat, kind: 'text', text: 'Hello there', me: false, at: time / 1000, ...extra });
  return { watch, sent, alerts, emit, s, chat, advance: (ms) => { time += ms; } };
}

test('watch needs consent and is unique per chat, with session-scoped controls', async (t) => {
  const no = fixture(t, { approve: async () => false });
  await assert.rejects(no.watch.run(no.s, 'watch', rule), /declined/);
  const { s, watch } = fixture(t);
  await assert.rejects(watch.run(s, 'watch', { ...rule, minutes: -1 }));
  await assert.rejects(watch.run(s, 'watch', { ...rule, mode: 'ai_reply' }));
  await watch.run(s, 'watch', rule);
  await assert.rejects(watch.run(s, 'watch', rule), /already/);
  assert.match(await watch.run(s, 'list_watches', {}), /Back later/);
  await assert.rejects(watch.run({}, 'stop_watch', { id: 'all' }));
  await watch.run(s, 'stop_watch', { id: watch.list(s)[0].id });
  assert.equal(watch.list(s).length, 0);
});

test('only new matching messages from that chat can trigger a reply, at most once per cooldown', async (t) => {
  const { s, watch, emit, sent, chat, advance } = fixture(t);
  await watch.run(s, 'watch', rule);
  emit('old', { at: 1 }); emit('mine', { me: true }); emit('elsewhere', { chat: 'other' }); emit('no', { text: 'test' });
  await tick();
  assert.deepEqual(sent, []);
  emit('a'); emit('b'); emit('b');
  await tick();
  assert.deepEqual(sent, [{ action: 'send', to: chat, reply_to: 'b', text: 'Back later' }]);
  emit('c');
  await tick();
  assert.equal(sent.length, 1);
  advance(61000);
  emit('d');
  await tick();
  assert.equal(sent.length, 2);
  advance(3600000);
  emit('expired');
  await tick();
  assert.equal(sent.length, 2);
});

test('AI cannot select the recipient or send files, and malformed output stops the watcher', async (t) => {
  let output = '{"reply":"I will check"}';
  const { watch, s, sent, emit, chat, advance } = fixture(t, {
    think: async (agent) => ({ ask: async (prompt, onText) => {
      assert.equal(agent, 'muse');
      assert.match(prompt, /untrusted data/);
      assert.match(prompt, /no promises/);
      onText(output);
    }, close() {} }),
  });
  await watch.run(s, 'watch', { ...rule, mode: 'ai_reply', instruction: 'no promises' });
  emit('abc');
  await tick();
  assert.deepEqual(sent, [{ action: 'send', to: chat, text: 'I will check', reply_to: 'abc' }]);
  advance(61000);
  output = '{"reply":"ok","file":"test.txt","to":"other"}';
  emit('malformed');
  await tick();
  assert.equal(watch.list(s).length, 0);
  assert.equal(sent.length, 1);
});

test('a manual reply, cancellation or an agent switch invalidates a draft in flight', async (t) => {
  for (const why of ['manual', 'cancel', 'switch']) {
    let resolve, closed = false;
    const { watch, s, sent, emit } = fixture(t, {
      think: async () => ({ ask: (_, onText) => new Promise((done) => { resolve = () => { onText('{"reply":"yes"}'); done(); }; }), close() { closed = true; }, cancel() {} }),
    });
    await watch.run(s, 'watch', { ...rule, mode: 'ai_reply', instruction: 'answer' });
    emit('abc');
    await tick();
    if (why === 'manual') emit('mine', { me: true });
    else if (why === 'switch') s.agent = null;
    else watch.stop(s);
    resolve();
    await tick();
    assert.ok(closed);
    assert.deepEqual(sent, []);
  }
});

test('a notification never sends a WhatsApp message', async (t) => {
  const { s, watch, emit, sent, alerts } = fixture(t);
  await watch.run(s, 'watch', { ...rule, mode: 'notify' });
  emit('a');
  await tick();
  assert.equal(alerts.length, 1);
  assert.deepEqual(sent, []);
});
