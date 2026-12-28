// Visible profile photos in a local stand-in. No real account or CDN.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { start } from './lib.mjs';

if (!process.env.AIO_WHATSAPP_PRETEND || !process.env.FAKE_DEVIN_STATE) throw Error('Use the local stand-ins.');
const home = process.env.AIO_WHATSAPP_HOME = join(process.argv[3], 'portrait-stand-in');
mkdirSync(home, { recursive: true });
writeFileSync(join(home, 'linked'), '');
const h = await start('test portraits'), { until, js, click } = h;
await h.run(async () => {
  await until('linked', "!document.querySelector('#rail-whatsapp').hidden");
  const db = new DatabaseSync(join(home, 'chats.db'));
  const person = '123@s.whatsapp.net';
  const known = [[person, 'Ana'], ['456@g.us', 'Friends'], ['789@newsletter', 'Updates'], ['12@s.whatsapp.net', 'Private'], ['34@s.whatsapp.net', 'Broken']];
  const image = await js("document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]");
  for (const [i, [chat, name]] of known.entries()) {
    const at = 1700000000 - i;
    db.prepare('INSERT INTO people VALUES (?, ?, 3)').run(chat, name);
    db.prepare('INSERT INTO chats (jid, at) VALUES (?, ?)').run(chat, at);
    db.prepare("INSERT INTO messages (chat,id,sender,me,at,kind,text,file,quote,raw,state) VALUES (?, 'x', ?, 0, ?, 'text', 'Hello', '', '', x'', 0)").run(chat, person, at);
    if (name !== 'Private') writeFileSync(join(home, 'face-' + chat.replace(/[^a-z0-9]/gi, '') + '.jpg'), name === 'Broken' ? 'bad' : Buffer.from(image, 'base64'));
  }
  db.close();
  await click('#rail-whatsapp');
  await until('person, group and channel have photos', "['chat','group','channel'].every(kind => document.querySelector('.wa-list .wa-face.' + kind + ' img')?.naturalWidth > 0)");
  await click('.wa-list .wa-face.group');
  await until('group header and sender photos', "document.querySelector('.wa-main .wa-head .wa-face img')?.naturalWidth && document.querySelector('.wa-sender img')?.naturalWidth");
  await click('.wa-list .wa-face.chat');
  await until('person in the header', "document.querySelector('.wa-head .wa-face.chat img')?.naturalWidth");
  await until('private and broken images leave initials', "[...document.querySelectorAll('.wa-list .wa-face')].slice(3).map(x => x.querySelector('img') ? 'image' : x.innerText).join() === 'P,B'");
  await js("window.__TAURI__.core.invoke('whatsapp_line', { what: 'pretend_ring', chat: '123@s.whatsapp.net', on: null }).then(() => 1)");
  await until('the incoming call uses the same photo', "document.querySelector('#call-bar .wa-face img')?.naturalWidth > 0");
  await h.shot('portraits');
  await click('#call-bar .line-end');
});
