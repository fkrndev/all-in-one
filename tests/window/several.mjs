// One message for several models, and keys the user chose.
import { rmSync, existsSync, readdirSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test several'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const input = id('input'), ready = `!${input}.disabled && !!document.querySelector('#options .model')`, titles = `[...document.querySelectorAll('#sessions li .open')].map((x) => x.textContent)`;
const open = async (agent) => { await js(`localStorage.setItem('agent', '"${agent}"'); location.reload()`); await sleep(1000); await until(`${agent} ready`, `${ready} && ${id('agent-name')}.textContent.toLowerCase() === '${agent}'`, 20000); };
const press = async (k, code, modifiers) => { const p = { key: k, code, modifiers, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) }; await h.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...p }); await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'open-turns', 'own-keys'].forEach((k) => localStorage.removeItem(k))`); await open('claude'); await open('devin');
  await js(`${input}.focus()`); await type('compare this'); await js(`${id('attach')}.click()`); await h.item('Send to several models'); await until('the choice of models', `document.querySelectorAll('.compare-model').length > 4`);
  const tick = (word) => js(`[...document.querySelectorAll('.compare-model')].find((x) => x.querySelector('span').textContent === '${word}').click()`);
  await tick('Haiku'); ok('one is not enough', await js(`document.querySelector('.dialog .primary').disabled`)); await tick('Sonnet'); await js(`[...document.querySelectorAll('.compare-model')].find((x) => /SWE/.test(x.textContent)).click()`); await until('three chosen', `document.querySelector('.dialog .primary').textContent === 'Send to 3 models'`); await h.shot('several'); await js(`document.querySelector('.dialog .primary').click()`);
  await until('three sessions work on it', `${titles}.filter((x) => /: compare this$/.test(x)).length >= 3`, 40000); await until('the board shows them', `[...document.querySelectorAll('.card')].filter((x) => /: compare this/.test(x.innerText)).length === 3`, 15000); await sleep(1500); await h.shot('several-board');
  const trees = `${h.repo}.worktrees`; ok('each in a copy of its own', existsSync(trees) && readdirSync(trees).length === 3, existsSync(trees) ? readdirSync(trees).join() : 'none');
  await js(`[...document.querySelectorAll('#sessions li .open')].find((x) => /^Haiku: compare/.test(x.textContent)).click()`); await until('with the model that was chosen', `${idle} && /Haiku/.test(document.querySelector('#options .model').innerText) && /echo: compare this/.test(document.querySelector('#scroll .log').innerText)`, 15000);

  await press('/', 'Slash', 2); const row = `[...document.querySelectorAll('.shortcuts .item')].find((x) => /^Settings/.test(x.innerText))`; await until('the list of keys', `!!${row}`); const change = () => js(`(() => { const b = ${row}.querySelector('.change-key'); b.focus(); b.click(); })()`);
  await change(); await until('waits for keys', `/Press the new keys/.test(${row}.innerText)`); await press('k', 'KeyK', 2); await until('says that they are taken', `/already used for “Search sessions”/.test(${row}.innerText) && !document.querySelector('dialog[open]')`); await press('j', 'KeyJ', 2); await until('takes free ones', `/Ctrl\\s*J/.test(${row}.innerText) && /Reset/.test(${row}.innerText)`); await h.shot('own-keys');
  await js(`${id('new')}.click()`); await until('elsewhere', `!document.querySelector('.shortcuts')`); await press('j', 'KeyJ', 2); await until('they work', `/Theme/.test(${id('scroll')}.innerText)`); await press('/', 'Slash', 2); await until('the list again', `!!${row}`); await js(`[...${row}.querySelectorAll('.change-key')].at(-1).click()`); await until('and back to the usual ones', `/Ctrl\\s*,/.test(${row}.innerText)`);
  await js(`['agent', 'own-keys'].forEach((k) => localStorage.removeItem(k))`);
  // The copies are deleted together with their sessions.
  await js(`(${h.mine})?.querySelector('li .open')?.click()`);
});
