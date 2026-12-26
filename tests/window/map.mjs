// The code map comes with sessions of both agents, is on from the start, and can be turned off.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test v'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`;
const row = `[...document.querySelectorAll('#environment .row, #environment div')].find((x) => /^\\s*Code map/.test(x.innerText))?.innerText`, ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
const toggle = `document.querySelector('.settings [aria-label="Code map"]')`;
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'code-map'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('on from the start', `${ready} && /On/.test(${row})`, process.env.REAL_CODE_MAP ? 90000 : 30000); await h.shot('map');
  await send('SERVERS'); await until('Devin receives it, with a folder of its own', `${idle} && ${h.text}.includes('Servers: code-map CBM_CACHE_DIR+CBM_RUNTIME_DIR+CBM_MEM_BUDGET_MB,preview AIO_RELAY').valueOf() && ${h.text}.includes(',claude AIO_RELAY')`);
  await send('LOOKUP'); await until('searching needs no permission', `${idle} && ${h.text}.includes('Echo: LOOKUP') && document.querySelectorAll('.tool.completed').length === 1`);
  await send('FORGET'); await until('deleting is still asked about', `/delete_project from code-map/.test(document.querySelector('.ask')?.innerText)`); await js(`[...document.querySelectorAll('.ask button')].find((b) => b.textContent === 'Deny').click()`); await until('refused', `${idle} && ${h.text}.includes('Echo: FORGET')`);
  await click('#agent'); await h.item('Claude'); await until('switch to Claude', `${idle} && ${id('agent-name')}.textContent === 'Claude' && ${ready}`); await send('STATE one'); await until('Claude too, and its reading tools do not keep asking', `${idle} && (${last}).includes('"map":"code-map,preview,schedule,forms,app,notes,sessions,devin","allowed":42')`);
  await js(`${id('more')}.click()`); await h.item('Settings'); await until('it has a switch', `${toggle}?.getAttribute('aria-checked') === 'true' && /stays on this computer/.test(document.querySelector('.settings').innerText)`); await h.shot('map-settings');
  await js(`${toggle}.click()`); await until('turned off', `${toggle}.getAttribute('aria-checked') === 'false' && /Off/.test(${row})`);
  await key('n', 'KeyN', 2); await until('new session', `!document.querySelector('.settings') && ${id('title')}.textContent === 'New session' && ${ready}`); await send('SERVERS again'); await until('a new session comes without it', `${idle} && ${h.text}.includes('Servers: preview AIO_RELAY')`);
  await js(`location.reload()`); await sleep(1000); await until('the choice is remembered', `${ready} && /Off/.test(${row})`);
  await js(`${id('more')}.click()`); await h.item('Settings'); await js(`${toggle}.click()`); await until('turned on again', `/On/.test(${row})`);
});
