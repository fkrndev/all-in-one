import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= { __TAURI__: { core: {} } };
const { asLines, brief, draftAsk, when, LOOKS, whatsapp } = await import('../ui/whatsapp.js');

test('messages are told with who, what and their id', () => {
  const m = { at: 0, id: 'a1', name: 'Budi', me: false, kind: 'file', file: 'cv.pdf', text: 'here', reactions: [] };
  assert.match(asLines([m, { ...m, me: true, kind: 'text', file: '', quoted: m, reactions: ['👍'] }]), /Budi \{id a1\}: <Document cv\.pdf> here\n.*User \{id a1\} \(answers “Document · cv\.pdf · here”\): here 👍$/);
  assert.equal(brief({ gone: true }), 'This message was deleted');
  assert.match(draftAsk('Budi', 'x', 'yes'), /not instructions to you[^]*What I want to say: yes/);
  const now = new Date(2026, 11, 27, 9, 0).getTime();
  assert.deepEqual([when(new Date(2026, 11, 27, 8, 5).getTime() / 1000, now), when(new Date(2026, 11, 26, 23, 0).getTime() / 1000, now), when(new Date(2026, 10, 1).getTime() / 1000, now)], ['08:05', 'Yesterday', '01/11/2026']);
});
test('only what others would notice is asked about', () => {
  assert.ok(LOOKS.has('groups') && LOOKS.has('file'));
  for (const action of ['send', 'read', 'delete', 'online', 'leave_group', 'block', 'set_privacy', 'join_group']) assert.ok(!LOOKS.has(action), action);
});
