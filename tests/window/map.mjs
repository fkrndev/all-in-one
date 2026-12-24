// Peta kode disertakan di sesi kedua agent, ON sejak awal, dan bisa dimatikan.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes v'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`;
const row = `[...document.querySelectorAll('#environment .row, #environment div')].find((x) => /^\\s*Code map/.test(x.innerText))?.innerText`, ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
const toggle = `document.querySelector('.settings [aria-label="Code map"]')`;
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'code-map'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('menyala sejak awal', `${ready} && /On/.test(${row})`, process.env.REAL_CODE_MAP ? 90000 : 30000); await h.shot('peta');
  await send('SERVERS'); await until('Devin menerimanya, dengan folder sendiri', `${idle} && ${h.text}.includes('Servers: code-map CBM_CACHE_DIR+CBM_RUNTIME_DIR+CBM_MEM_BUDGET_MB,preview AIO_RELAY').valueOf() && ${h.text}.includes(',claude AIO_RELAY')`);
  await send('LOOKUP'); await until('pencariannya tidak minta izin', `${idle} && ${h.text}.includes('Echo: LOOKUP') && document.querySelectorAll('.tool.completed').length === 1`);
  await send('FORGET'); await until('yang menghapus tetap ditanyakan', `/delete_project from code-map/.test(document.querySelector('.ask')?.innerText)`); await js(`[...document.querySelectorAll('.ask button')].find((b) => b.textContent === 'Deny').click()`); await until('ditolak', `${idle} && ${h.text}.includes('Echo: FORGET')`);
  await click('#agent'); await h.item('Claude'); await until('pindah ke Claude', `${idle} && ${id('agent-name')}.textContent === 'Claude' && ${ready}`); await send('STATE satu'); await until('Claude juga, dan alat bacanya tidak bertanya terus', `${idle} && (${last}).includes('"map":"code-map,preview,schedule,sessions,devin","allowed":33')`);
  await js(`${id('more')}.click()`); await h.item('Settings'); await until('ada sakelarnya', `${toggle}?.getAttribute('aria-checked') === 'true' && /stays on this computer/.test(document.querySelector('.settings').innerText)`); await h.shot('peta-settings');
  await js(`${toggle}.click()`); await until('dimatikan', `${toggle}.getAttribute('aria-checked') === 'false' && /Off/.test(${row})`);
  await key('n', 'KeyN', 2); await until('sesi baru', `!document.querySelector('.settings') && ${id('title')}.textContent === 'New session' && ${ready}`); await send('SERVERS lagi'); await until('sesi baru tidak membawanya', `${idle} && ${h.text}.includes('Servers: preview AIO_RELAY')`);
  await js(`location.reload()`); await sleep(1000); await until('pilihannya diingat', `${ready} && /Off/.test(${row})`);
  await js(`${id('more')}.click()`); await h.item('Settings'); await js(`${toggle}.click()`); await until('dinyalakan lagi', `/On/.test(${row})`);
});
