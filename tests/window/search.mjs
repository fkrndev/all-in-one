// Ctrl+K: titles and folders, and what was said in conversations with both agents, down to the message itself.
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test find'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, box = `(document.querySelector('.search .menu-list')?.innerText ?? '')`, lit = `[...(CSS.highlights.get('found') ?? [])].map(String).join()`;
const send = async (t) => { await type(t); await key('Enter'); await sleep(120); await until(`answered: ${t.slice(0, 24)}`, `${idle} && [...document.querySelectorAll('#scroll .user .text')].at(-1).textContent.trim().startsWith(${JSON.stringify(t.slice(0, 12))})`, 15000); };
const fresh = async (agent) => { await js(`localStorage.setItem('agent', '"${agent}"')`); await js(`document.getElementById('new').click()`); await until(`new with ${agent}`, `${ready} && ${id('title')}.textContent === 'New session' && ${id('agent-name')}.textContent.toLowerCase() === '${agent}'`); };
const look = async (text) => { await key('k', 'KeyK', 2); await until('the box', `!!document.querySelector('.search input')`); await h.cdp('Input.insertText', { text }); };
const visible = `(() => { const r = [...(CSS.highlights.get('found') ?? [])][0]?.getBoundingClientRect(), b = ${id('scroll')}.getBoundingClientRect(); return !!r && r.top > b.top && r.bottom < b.bottom; })()`;
/** Devin's own database, with what the stand-in was told. */
function database() {
  const folder = `${process.env.AIO_DEVIN_CONFIG}\\cli`, state = JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8')); mkdirSync(folder, { recursive: true }); rmSync(`${folder}\\sessions.db`, { force: true });
  const [session] = Object.entries(state.sessions ?? state).find(([, s]) => s?.title?.startsWith('quarterly')) ?? [];
  // Node's SQLite cannot make Devin's kind of index, so a small ready-made one gets the session's ID.
  copyFileSync(`${import.meta.dirname}\\..\\devin-sessions.db`, `${folder}\\sessions.db`); const code = `const { DatabaseSync } = require('node:sqlite'); new DatabaseSync(process.argv[1]).prepare('UPDATE message_nodes SET session_id = ?').run(process.argv[2])`;
  const made = spawnSync(process.execPath, ['--experimental-sqlite', '-e', code, `${folder}\\sessions.db`, session], { encoding: 'utf8' }); if (made.status) throw new Error(made.stderr);
}
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'view'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('Claude', ready);
  await fresh('claude'); await send('holiday plans'); await send('where does the purple elephant sleep?'); for (let i = 0; i < 14; i++) await send(`filler ${i}`);
  await fresh('devin'); await send('quarterly numbers'); await send('the silver penguin sings'); await send('and more'); database();
  await fresh('claude'); await send('something else');

  await look('holiday'); await until('a title', `/^holiday plans/.test(${box})`); await js(`document.querySelector('.search input').value = ''`); await h.cdp('Input.insertText', { text: 'test find' }); await until('folders count too', `/holiday plans[^]*quarterly numbers|quarterly numbers[^]*holiday plans/.test(${box}.split('In messages')[0])`); await js(`document.querySelector('.dialog').close()`);
  await look('PURPLE eleph'); await until('what was said, with the words marked', `/In messages\\s*holiday plans\\s*2 messages · test find\\s*Claude: [^]*purple elephant/.test(${box}) && document.querySelectorAll('.search mark').length === 2`, 15000); await h.shot('search');
  await key('ArrowDown', 'ArrowDown'); await js(`document.querySelector('.search .found-row').click()`); await until('opens the session at that message', `${id('title')}.textContent === 'holiday plans' && /purple/i.test(${lit}) && ${visible}`, 10000); ok('older messages were drawn for it', await js(`document.querySelectorAll('#scroll .message').length > 12`)); await h.shot('search-found');
  await look('silver penguin'); await until('Devin\'s index', `/In messages\\s*quarterly numbers[^]*You: the silver penguin/.test(${box})`, 8000); await js(`document.querySelector('.search .found-row').click()`); await until('opens Devin\'s session at the message', `${id('title')}.textContent === 'quarterly numbers' && /silver/.test(${lit}) && ${visible}`, 10000);
  await look('xylophone quartz'); await until('nothing found', `/^Nothing found/.test(${box})`, 8000); await js(`document.querySelector('.dialog').close()`);
  await js(`localStorage.removeItem('agent')`);
});
