// Pictures behind the app: the drawn ones, the user's own, and how strong they are.
import { rmSync, copyFileSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test back'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const settings = async () => { await js(`${id('more')}.click()`); await h.item('Settings'); await until('the choices', `document.querySelectorAll('.back').length >= 7`); await js(`document.querySelector('.backs').scrollIntoView({ block: 'center' })`); await sleep(150); }, pick = (name) => js(`[...document.querySelectorAll('.back')].find((x) => x.textContent.includes('${name}')).click()`), open = () => js(`(${h.mine}).querySelector('.open').click()`);
const shown = `getComputedStyle(${id('backdrop')}).getPropertyValue('--picture').slice(0, 30)`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'theme', 'look', 'backdrop'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`); ok('off at first', await js(`${id('backdrop')}.hidden && !document.body.classList.contains('pictured')`));
  await type('**Bold** and a list'); await key('Enter'); await until('answered', idle, 15000);
  const quiet = `getComputedStyle(document.querySelector('#environment small')).color`, before = await js(quiet);
  for (const [theme, name] of [['dark', 'Starfall'], ['light', 'Sakura'], ['dark', 'Neon city'], ['light', 'Seaside']]) {
    await settings(); await js(`(() => { const s = document.querySelector('select[aria-label="Theme"]'); s.value = '${theme}'; s.onchange(); })()`); await pick(name); await until(`${name} shows`, `!${id('backdrop')}.hidden && ${shown}.includes('data:image/svg')`); if (name === 'Starfall') await h.shot('back-settings'); await open(); await until('conversation', `!document.querySelector('.settings')`); await sleep(400); await h.shot(`back-${theme}-${name.replace(' ', '-')}`);
  }
  ok('quiet text stays quiet', await js(`(document.documentElement.style.colorScheme = 'light dark', true)`) && (await js(quiet)) !== await js(`getComputedStyle(document.body).color`), before);
  await settings(); await js(`(() => { const x = document.querySelector('[aria-label="Strength of the picture"]'); x.value = 50; x.oninput(); })()`); await until('stronger', `document.body.style.getPropertyValue('--shroud') === '0.50'`); ok('text stays covered', await js(`parseFloat(document.body.style.getPropertyValue('--veil')) > 60`)); await open(); await sleep(400); await h.shot('back-strong');
  await settings(); copyFileSync(new URL('../../src-tauri/icons/128x128.png', import.meta.url), `${h.dir}\\mine.png`); const { result: { root } } = await h.cdp('DOM.getDocument'), { result: { nodeId } } = await h.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '.settings input[type=file]' }); await h.cdp('DOM.setFileInputFiles', { nodeId, files: [`${h.dir}\\mine.png`] });
  await until('a picture of the user', `${shown}.includes('data:image/webp') && document.querySelector('.back[aria-checked="true"]').textContent.includes('Your picture')`); await js(`location.reload()`); await sleep(1000); await until('is remembered', `!${id('backdrop')}.hidden && ${shown}.includes('data:image/webp')`); await settings(); await pick('None'); await until('and off again', `${id('backdrop')}.hidden && !document.body.classList.contains('pictured')`);
  await js(`['theme', 'backdrop', 'agent'].forEach((k) => localStorage.removeItem(k)); indexedDB.deleteDatabase('pictures')`);
});
