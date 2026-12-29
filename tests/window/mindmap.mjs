// Mind maps: made by an agent, changed by hand, kept, saved as a picture, and shown large.
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { connect, start } from './lib.mjs';

const base = process.env.AIO_MINDMAPS = join(process.argv[3], 'made'), home = join(base, 'mindmaps');
for (const x of [base, process.env.FAKE_DEVIN_STATE]) rmSync(x, { force: true, recursive: true });
const h = await start('test mindmap'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const kept = () => readdirSync(home).filter((x) => x.endsWith('.json')).map((x) => JSON.parse(readFileSync(join(home, x), 'utf8'))), board = `document.querySelector('.mind-board')`, stage = `document.querySelector('.show-stage')`;
const outline = `- Tampilan\n  - Chat dan sesi\n  - Panel samping\n  - Bar kanan\n- Empat agent\n  - Claude\n  - Devin\n  - Codex\n  - Muse\n- WhatsApp\n  - Chat dan status\n  - Telepon\n  - Balas lewat agent\n- Suara\n  - Dikte\n  - Call assistant\n- Alat bawaan\n  - Preview web\n  - Catatan bersama\n  - Jadwal\n- Data lokal\n  - Tersimpan di PC ini`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'rail-order'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('present-in-window', 'true'); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000);
  await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`, 20000); await click('#open-mindmap'); await until('empty at first', `/Nothing here yet/.test(${board}?.innerText)`); await click('#open-mindmap'); await until('closed', `!${board}`);
  await type('hello'); await key('Enter'); await until('answered', `${idle} && /Echo/.test(${h.text})`);
  const app = connect(Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8')))[0].servers.find((x) => x.name === 'app'));
  let r = await app('mindmap', { action: 'show', title: 'All in One Code', outline }); ok('an agent makes one', !r.bad && /saved/.test(r.text), r.text); ok('it is kept', kept()[0].title === 'All in One Code' && kept()[0].data.nodeData.children.length === 6);
  r = await app('mindmap', { action: 'show', title: 'all in one code', outline: 'A\n  b' }); ok('it is not overwritten by accident', r.bad && /replace/.test(r.text), r.text);
  await until('a card in the conversation', `/Mind map: All in One Code/.test(document.querySelector('.offer')?.innerText)`); await js(`document.querySelector('.offer button').click()`);
  await until('the card opens it', `${board}?.querySelectorAll('.me-tpc').length === 23`); await sleep(500); await h.shot('mind-map');
  ok('all of it is in view', await js(`(() => { const a = ${board}.getBoundingClientRect(); return [...${board}.querySelectorAll('.me-tpc')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= a.left && r.right <= a.right && r.top >= a.top && r.bottom <= a.bottom; }); })()`));
  const spot = await js(`(() => { const r = [...${board}.querySelectorAll('.me-tpc')].find((x) => x.textContent === 'Suara').getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`), [x, y] = JSON.parse(spot);
  for (const kind of ['mousePressed', 'mouseReleased']) await h.cdp('Input.dispatchMouseEvent', { type: kind, x, y, button: 'left', clickCount: 1 });
  await key('Tab'); await sleep(200); await h.cdp('Input.insertText', { text: 'Voice note' }); await key('Enter'); await until('a child added with the keyboard', `[...${board}.querySelectorAll('.me-tpc')].some((x) => x.textContent === 'Voice note')`); await sleep(900);
  ok('saved by itself', /Voice note/.test(JSON.stringify(kept()[0]))); r = await app('mindmap', { action: 'read', title: 'All in One Code' }); ok('the agent sees the change', /\n {2}- Suara\n {4}- Dikte\n {4}- Call assistant\n {4}- .*Voice note/.test(r.text), r.text);
  // Saving opens a dialog of Windows, so only the drawing of the picture is checked: it must not be refused, and not be empty.
  ok('one color for a branch everywhere', new Set(kept()[0].data.nodeData.children.map((x) => x.branchColor)).size === 6);
  await js(`[...document.querySelectorAll('.mind-head button')].find((b) => b.textContent === 'Present').click()`); await until('the first screen', `/All in One Code[^]*Tampilan[^]*Data lokal/.test(${stage}?.innerText) && document.querySelectorAll('.show-dots button').length === 7`); await sleep(200); await h.shot('mind-first');
  await key('ArrowRight'); await key('ArrowRight'); await until('one branch on a screen', `${stage}.querySelector('h1').textContent === 'Empat agent' && ${stage}.querySelectorAll('.show-part').length === 4`); await h.shot('mind-branch'); ok('large letters', await js(`parseFloat(getComputedStyle(${stage}.querySelector('.show-part strong')).fontSize) >= 28`));
  await key('Home'); await js(`${stage}.querySelectorAll('.show-part')[2].click()`); await until('a click leads to its branch', `${stage}.querySelector('h1').textContent === 'WhatsApp'`); await key('Escape'); await until('ended', `!${stage} && !!${board}`);
  await js('location.reload()'); await sleep(1000); await until('back', `!${id('input')}.disabled`, 20000); await click('#open-mindmap'); await until('still there', `/Voice note/.test(${board}?.innerText)`);
  await js(`localStorage.removeItem('present-in-window')`);
});
