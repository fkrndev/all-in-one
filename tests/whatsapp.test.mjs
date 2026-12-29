import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= { __TAURI__: { core: {} } };
const { byChat, asLines, brief, draftAsk, when, LOOKS, whatsapp } = await import('../ui/whatsapp.js');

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

test('what can be shown here is told by the name of the file', async () => {
  const { showsAs, sizeOf } = await import('../ui/wa-view.js');
  const as = (file, mime) => showsAs({ kind: 'file', file, mime });
  assert.deepEqual([as('a.PDF'), as('CV.docx'), as('x.csv'), as('clip.mov'), as('p.png'), as('page.html'), as('song.mp3')], ['pdf', 'word', 'text', 'video', 'image', 'text', 'audio']);
  // Programs and archives are only saved, whatever they claim to be.
  assert.deepEqual([as('a.exe', 'application/pdf'), as('a.zip'), as('noname', 'application/pdf'), as('noname')], ['', '', 'pdf', '']);
  assert.deepEqual([showsAs({ kind: 'video' }), showsAs({ kind: 'sticker' }), showsAs({ kind: 'location' })], ['video', 'image', '']);
  assert.deepEqual([sizeOf(0), sizeOf(900), sizeOf(45_300), sizeOf(2_340_000)], ['', '900 B', '45 KB', '2.3 MB']);
});
test('search shows each chat once, with its newest fitting message', () => {
  const x = (chat, at) => ({ chat, at, id: `${chat}${at}` });
  assert.deepEqual(byChat([x('meta', 3), x('ana', 9), x('meta', 7), x('meta', 1)]).map(({ m, more }) => [m.id, more]), [['ana9', 0], ['meta7', 2]]);
});
