// Visible profile photos in a local stand-in. No real account or CDN.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  const viewer = "document.querySelector('.wa-viewer')";
  await click('.wa-list .wa-face.group');
  await until('a photo opens large, and the chat does not', viewer + "?.querySelector('.viewer-room img:not(.viewer-small)')?.naturalWidth > 0 && !document.querySelector('.wa-log')");
  await h.shot('portrait-large');
  await js(viewer + ".querySelector('.viewer-close').click()");
  const open = (kind) => js(`document.querySelector('.wa-list .wa-face.${kind}').closest('button').click()`);
  await open('group');
  await until('group header and sender photos', "document.querySelector('.wa-main .wa-head .wa-face img')?.naturalWidth && document.querySelector('.wa-sender img')?.naturalWidth");
  await open('chat');
  await until('person in the header', "document.querySelector('.wa-head .wa-face.chat img')?.naturalWidth");
  await until('private and broken images leave initials', "[...document.querySelectorAll('.wa-list .wa-face')].slice(3).map(x => x.querySelector('img') ? 'image' : x.innerText).join() === 'P,B'");
  // A long chat whose photos load late: it stays at the end, unless the user went up.
  const long = new DatabaseSync(join(home, 'chats.db')), line = long.prepare("INSERT INTO messages (chat,id,sender,me,at,kind,text,file,quote,raw,state) VALUES (?, ?, ?, 0, ?, ?, ?, ?, '', x'', 0)"), tall = await js("(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 400; return c.toDataURL('image/jpeg').split(',')[1]; })()");
  mkdirSync(join(home, 'files'), { recursive: true });
  for (let i = 0; i < 40; i++) { const photo = i > 34; line.run(person, 'long' + i, person, 1700001000 + i, photo ? 'image' : 'text', photo ? '' : 'Line ' + i, photo ? 'picture.jpg' : ''); if (photo) writeFileSync(join(home, 'files', 'long' + i + ' picture.jpg'), Buffer.from(tall, 'base64')); }
  long.close();
  await js("document.querySelector('.wa-list .wa-face.group').closest('button').click()"); await until('another chat', "document.querySelector('.wa-main strong')?.textContent === 'Friends'"); await js("document.querySelector('.wa-list .wa-face.chat').closest('button').click()");
  const gap = "(() => { const l = document.querySelector('.wa-log'); return l.scrollHeight - l.scrollTop - l.clientHeight; })()";
  await until('the photos are loaded', "document.querySelectorAll('.wa-picture img').length >= 2 && [...document.querySelectorAll('.wa-picture img')].every((x) => x.naturalHeight === 400)"); await new Promise((r) => setTimeout(r, 700));
  await until('and the chat is at its end, without a button', `${gap} < 5 && document.querySelector('.wa-lower').hidden`);
  await js("document.querySelector('.wa-log').scrollTop = 200"); await until('further up there is a button', "!document.querySelector('.wa-lower').hidden"); await new Promise((r) => setTimeout(r, 600)); if (await js("document.querySelector('.wa-log').scrollTop") > 900) throw Error('FAILED: the user is left alone further up'); await h.shot('wa-lower');
  await click('.wa-lower'); await until('it leads to the end', `${gap} < 5 && document.querySelector('.wa-lower').hidden`);
  await js("(() => { const i = document.querySelector('.wa-side input[type=search]'); i.value = 'Line'; i.oninput(); })()"); await until('found messages are one row for each chat', "/Messages with “Line”/.test(document.querySelector('.wa-list').innerText) && document.querySelectorAll('.wa-list .wa-more').length === 1 && document.querySelector('.wa-more').textContent === '+34' && document.querySelector('.wa-who b').textContent === 'Line'"); await h.shot('wa-search');
  await js("(() => { const i = document.querySelector('.wa-side input[type=search]'); i.value = ''; i.oninput(); })()"); await until('the list again', "!document.querySelector('.wa-more') && document.querySelectorAll('.wa-list > button').length === 5");
  // Files: pasted, dragged, taken out again, and sent with the text.
  const sends = () => { try { return readFileSync(process.env.AIO_WHATSAPP_PRETEND, 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((x) => x.name === 'send').map((x) => x.args); } catch { return []; } }, already = sends().length, other = join(home, 'brief klien.pdf');
  writeFileSync(other, 'pdf');
  await js("(() => { const f = document.querySelector('.wa-write textarea'), d = new DataTransfer(), bytes = Uint8Array.from(atob('" + tall + "'), (c) => c.charCodeAt(0)); d.items.add(new File([bytes], 'image.png', { type: 'image/png' })); f.focus(); f.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()");
  await until('a pasted picture waits above the text', "document.querySelectorAll('.wa-held').length === 1 && document.querySelector('.wa-held img')?.naturalHeight === 400");
  await js("window.__TAURI__.event.emit('tauri://drag-enter', { paths: [] })"); await until('it says where dragged files go', "document.querySelector('.wa-main').classList.contains('dropping')"); await h.shot('wa-dropping');
  await js('window.__TAURI__.event.emit("tauri://drag-drop", { paths: ' + JSON.stringify([other, join(home, 'linked')]) + ' })'); await until('dragged files wait as well', "document.querySelectorAll('.wa-held').length === 3 && !document.querySelector('.wa-main').classList.contains('dropping')");
  await js("document.querySelectorAll('.wa-held button')[2].click()"); await until('one is taken out', "document.querySelectorAll('.wa-held').length === 2"); await js("(() => { const f = document.querySelector('.wa-write textarea'); f.value = 'Ini berkasnya'; f.focus(); })()"); await h.shot('wa-tray');
  if (sends().length !== already) throw Error('FAILED: nothing goes out before the user sends it');
  await h.key('Enter'); await until('gone from here', "!document.querySelector('.wa-tray') && document.querySelector('.wa-write textarea').value === ''");
  for (let i = 0; i < 30 && sends().length < already + 2; i++) await new Promise((r) => setTimeout(r, 100));
  const out = sends().slice(already); if (out.length !== 2 || out.some((x) => x.to !== person) || out[0].text !== 'Ini berkasnya' || !/Picture [\d-]+ [\d.]+\.png$/.test(out[0].file) || out[1].file !== other || out[1].text) throw Error('FAILED: sent in order, with the text once ' + JSON.stringify(out)); console.log('OK   sent in order, with the text once');
  // Status updates of the last day.
  const more = new DatabaseSync(join(home, 'chats.db')), now = Math.floor(Date.now() / 1000), put = more.prepare("INSERT INTO messages (chat,id,sender,me,at,kind,text,file,quote,raw,state) VALUES ('status@broadcast', ?, ?, 0, ?, ?, ?, ?, '', x'', 0)");
  put.run('st1', person, now - 600, 'text', 'Selamat pagi semua', ''); put.run('st2', person, now - 500, 'image', 'di kantor', 'picture.jpg'); put.run('st3', '12@s.whatsapp.net', now - 900, 'text', 'Libur dulu', ''); put.run('old', '34@s.whatsapp.net', now - 90000, 'text', 'too old', '');
  more.prepare('INSERT INTO chats (jid, at) VALUES (?, ?)').run('status@broadcast', now); more.close();
  mkdirSync(join(home, 'files'), { recursive: true }); writeFileSync(join(home, 'files', 'st2 picture.jpg'), Buffer.from(image, 'base64'));
  await js("[...document.querySelectorAll('.wa-tabs button')].find(b => b.firstChild.textContent === 'Status').click()");
  const list = "document.querySelector('.wa-list').innerText", story = "document.querySelector('.wa-story')";
  await until('status updates, the latest person first', `/My status[^]*Click to add[^]*Recent[^]*Ana[^]*Private/.test(${list}) && !/Broken|Viewed/.test(${list}) && document.querySelectorAll('.wa-status')[1].querySelectorAll('circle').length === 2`);
  await h.shot('status-list');
  await js("document.querySelectorAll('.wa-status')[1].click()");
  await until('the text of the first', `/Ana[^]*Selamat pagi semua/.test(${story}?.innerText)`); await h.shot('status-text');
  await js(`${story}.querySelector('.after').click()`);
  await until('the picture after it, with its words', `${story}.querySelector('.story-room img:not(.viewer-small)')?.naturalWidth > 0 && /di kantor/.test(${story}.innerText)`); await h.shot('status-picture');
  await js(`${story}.querySelector('.story-who button').click()`); await until('the profile photo from there', `${viewer}?.querySelector('.viewer-room img:not(.viewer-small)')?.naturalWidth > 0`); await js(viewer + ".querySelector('.viewer-close').click()");
  await js(`(() => { const f = ${story}.querySelector('form'); f.querySelector('input').value = 'Mantap'; f.requestSubmit(); })()`); await until('answered', `/Sent/.test(${story}.innerText)`);
  const acts = readFileSync(process.env.AIO_WHATSAPP_PRETEND, 'utf8').trim().split('\n').map((x) => JSON.parse(x)), last = acts.findLast((x) => x.name === 'send')?.args;
  if (last?.to !== person || last.status !== 'st2' || acts.filter((x) => x.name === 'status_seen').map((x) => x.args.id).join() !== 'st1,st2') throw Error('FAILED: receipts and reply ' + JSON.stringify(acts));
  await js(`${story}.querySelector('.after').click()`); await until('then the next person', `/Private[^]*Libur dulu/.test(${story}.innerText)`); await js(`${story}.querySelector('.viewer-close').click()`);
  await until('all are seen', `/Viewed[^]*Ana[^]*Private/.test(${list}) && !/Recent/.test(${list})`);
  await js("[...document.querySelectorAll('.wa-tabs button')].find(b => b.firstChild.textContent === 'All').click()"); await until('not among the chats', `document.querySelectorAll('.wa-list > button').length === 5`);
  await js("window.__TAURI__.core.invoke('whatsapp_line', { what: 'pretend_ring', chat: '123@s.whatsapp.net', on: null }).then(() => 1)");
  await until('the incoming call uses the same photo', "document.querySelector('#call-bar .wa-face img')?.naturalWidth > 0");
  await h.shot('portraits');
  await click('#call-bar .line-end');
});
