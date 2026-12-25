// The color themes in Settings: each is used at once, kept, and combined with light and dark.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test looks'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`, color = `getComputedStyle(document.body).backgroundColor`;
const settings = async () => { await js(`${id('more')}.click()`); await h.item('Settings'); await until('settings', `document.querySelectorAll('.look').length === 11`); await js(`document.querySelector('.looks').scrollIntoView({ block: 'center' })`); await sleep(200); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'look', 'theme'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  await type('colors'); await key('Enter'); await until('answered', idle, 15000); await sleep(500);
  const names = await (async () => { await settings(); return js(`[...document.querySelectorAll('.look')].map((x) => x.textContent)`); })(), seen = new Set();
  ok('blue is the default', await js(`document.querySelector('.look[aria-checked="true"]').textContent === 'Blue'`));
  for (const mode of ['dark', 'light']) {
    await js(`(() => { const s = document.querySelector('select[aria-label="Theme"]'); s.value = '${mode}'; s.onchange(); })()`);
    for (const name of names) { await js(`[...document.querySelectorAll('.look')].find((x) => x.textContent === '${name}').click()`); await sleep(250); seen.add(await js(`${color} + getComputedStyle(document.documentElement).getPropertyValue('--blue') + '${mode}'`)); if (process.env.KEEP) await h.shot(`look-${mode}-${name}`); }
  }
  ok('each one looks different', seen.size === 22, seen.size);
  await js(`[...document.querySelectorAll('.look')].find((x) => x.textContent === 'Forest').click()`); const forest = await js(color); await js(`location.reload()`); await sleep(1000); await until('kept', `${ready} && ${color} === '${forest}' && document.documentElement.dataset.look === 'forest'`, 15000);
  await js(`['look', 'theme', 'agent'].forEach((k) => localStorage.removeItem(k))`);
});
