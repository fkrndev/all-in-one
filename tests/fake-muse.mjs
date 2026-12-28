// A stand-in for muse-cli, so that no plan is used. The messages follow recordings of muse-cli 0.3.39. Run it through `AIO_MUSE=...\tests\fake-muse.cmd`.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const file = process.env.FAKE_MUSE_STATE, store = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { seq: 5000, chats: {} }, keep = () => writeFileSync(file, JSON.stringify(store));
if (process.argv[2] !== 'muse_cli.bridge') { appendFileSync(`${file}.log`, `${process.argv.slice(2).join(' ')}\n`); process.exit(); }
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), tell = (event, data) => send({ event, data }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let chat = null;
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const message = (role, text, final, seq, more = {}) => tell(final ? 'message' : 'draft', { session_id: chat, message: { seq, id: `m${seq}`, role, text, final, push: false, reply_to: null, files: [], choices: [], card: null, widget: false, ...more } });
const block = (call) => `\`\`\`tool\n${JSON.stringify(call)}\n\`\`\``;

async function answer(whole) {
  // The first message of a chat also explains how to work, and one after another agent carries a note.
  const text = whole.split("The user's message:\n").at(-1).replace(/^<handoff id=[^]*?<\/handoff>\s*/, ''), seq = ++store.seq, results = text.startsWith('[Result');
  keep();
  const say = async (words) => { for (let i = 6; i < words.length; i += 12) { message('assistant', words.slice(0, i), false, seq); await sleep(5); } message('assistant', words, true, seq); };
  if (results) return say(`Done with it: ${text}`);
  if (text.includes('SLOW')) return;
  const picture = { path: 'sandbox://workspace/sun.png', kind: 'image', mime: 'image/png', label: 'A small sun', byte_len: PICTURE.length };
  if (text.includes('DRAW')) { await say('I drew it.'); store.seq++; keep(); return message('assistant', '', true, seq + 1, { files: [picture], widget: true }); }
  // It comes after the turn is over.
  if (text.includes('LATER')) { await say('It takes a moment.'); await sleep(7000); store.seq++; keep(); return message('assistant', '', true, seq + 1, { files: [{ ...picture, label: 'A late sun', path: 'sandbox://workspace/late.png' }], widget: true }); }
  if (text.includes('SAVE')) return say(block({ tool: 'download', from: 'workspace/sun.png', path: 'pictures/sun.png' }));
  if (text.includes('UPLOAD')) return say(block({ tool: 'upload', path: 'pictures/sun.png' }));
  if (text === 'WATCH_CONTACT') return say(block({ tool: 'use', server: 'whatsapp', name: 'watch', args: { chat: '6281@s.whatsapp.net', mode: 'ai_reply', instruction: 'Reply politely about zebra' } }));
  if (text.startsWith('Draft one short, natural') && text.includes('zebra')) return say('{"reply":"Hello from Muse"}');
  if (text.includes('MUSE_WATCH')) return say([
    { tool: 'use', server: 'wake', name: 'after', args: { seconds: 240, note: 'check zebra' } },
    { tool: 'use', server: 'wake', name: 'list_waits', args: {} },
    { tool: 'use', server: 'wake', name: 'cancel_wait', args: { id: 'all' } },
  ].map(block).join('\n'));
  if (text.includes('REPORT')) return say(block({ tool: 'use', server: 'app', name: 'show_file', args: { path: 'note me.txt', caption: 'Local report' } }));
  if (text.includes('SERVERS')) return say(`${block({ tool: 'tools' })}\n${block({ tool: 'tools', server: 'notes' })}\n${block({ tool: 'use', server: 'notes', name: 'remember', args: { note: 'Muse was here' } })}\n${block({ tool: 'use', server: 'notes', name: 'nothing' })}`);
  // One of this chat, and one of another.
  if (text.includes('APPROVE')) tell('approvals', { pending: [{ id: 'a1', session_id: chat, action: 'Send an email', title: 'Allow?' }, { id: 'a2', session_id: 'other', action: 'Post a story', title: 'Allow?' }] });
  if (text.includes('EDIT')) return say(`I change it.\n\n${block({ tool: 'read', path: 'src/app.js' })}\n${block({ tool: 'edit', path: 'src/app.js', old: 'let b = 2;', new: 'let b = 7;' })}`);
  if (text.includes('OPTIONS')) return message('assistant', 'Which color? [[hatch_widget:w1]]', true, seq, { choices: [{ id: 'w1', options: ['Red wine', 'Blue sea'], selected: null }] });
  if (text.includes('SHELL')) return say(block({ tool: 'run', command: 'echo from-shell; exit 3' }));
  if (text.includes('OUTSIDE')) return say(block({ tool: 'read', path: '../secret.txt' }));
  if (text.includes('LOOK')) { message('assistant', 'Let me look.', true, seq, { commentary: true }); await sleep(5000); store.seq++; keep(); return message('assistant', 'Here it is: zebra', true, seq + 1); }
  await say(`**Muse echo:** ${text}${text.includes('STATE') ? ` ${JSON.stringify({ briefed: store.chats[chat].briefed, chats: Object.keys(store.chats).length })}` : ''}`);
}

const signedIn = () => { const jar = join(process.env.USERPROFILE, '.config', 'muse-cli', 'cookies.txt'); return existsSync(jar) && /\thatch_sess\tfake-session/.test(readFileSync(jar, 'utf8')); };
const methods = {
  connect: () => ({ vm_id: 'vm', chat: { session_id: null, title: 'main chat' }, identity: { name: 'Test Muse' } }),
  new_chat: ({ title }) => { chat = randomUUID(); store.chats[chat] = { title, briefed: 0 }; keep(); return { chat: { session_id: chat, title } }; },
  open: ({ session_id }) => { if (!store.chats[session_id]) throw { kind: 'not_found', message: 'no such chat' }; chat = session_id; return { chat: { session_id, title: '' } }; },
  attach: ({ files }) => ({ items: files.map((f) => ({ type: f.mime.startsWith('image/') ? 'image' : 'file_ref', filename: f.name, size: readFileSync(f.path).length })) }),
  download: ({ path, dir }) => { mkdirSync(dir, { recursive: true }); const file = join(dir, path.split('/').at(-1)); writeFileSync(file, PICTURE); return { rows: [{ path, file, bytes: PICTURE.length }] }; },
  send: ({ text, items }) => { const baseline = store.seq++; if (text.includes('You are the coding agent')) store.chats[chat].briefed++; keep(); message('user', text, true, store.seq); setTimeout(() => answer(items?.length ? `${text}\nATTACHED ${items.map((x) => `${x.type} ${x.filename} ${x.size}`).join(', ')}` : text), 30); return { sent: true, baseline }; },
  session_op: ({ op, session_id }) => { if (op === 'delete') delete store.chats[session_id]; keep(); return {}; },
};
tell('ready', { version: '0.3.39', demo: false });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  try { if (!signedIn()) throw { kind: 'auth', message: 'cookies expired' }; send({ id, result: methods[method](params) }); } catch (error) { send({ id, error: { kind: error.kind ?? 'internal', message: String(error.message ?? error) } }); }
}
process.exit();
