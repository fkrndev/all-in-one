// The very first start on a computer without Claude and Codex: they are installed by themselves, and one that fails can be tried again.
import { rmSync } from 'node:fs';
import { launch } from './cdp.mjs';

const [exe, dir] = process.argv.slice(2);
for (const file of [process.env.AIO_CLAUDE, process.env.AIO_CODEX, `${dir}\\tried.txt`]) rmSync(file, { force: true });
const w = await launch(exe, '', dir), { js, until } = w, id = (x) => `document.getElementById('${x}')`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const row = (agent) => `document.querySelector('.setup [data-agent="${agent}"]')?.innerText ?? ''`, press = (box, label) => js(`[...document.querySelectorAll('${box} button')].find((b) => (b.querySelector('strong') ?? b).textContent === '${label}').click()`);
let code = 0;
try {
  await until('ready', `!!${id('open-settings')}.onclick`);
  await js(`(localStorage.clear(), localStorage.setItem('notify-volume', '0'), localStorage.setItem('notify-toast', 'false'), location.reload())`); await sleep(1000);
  await until('installs by itself', `/Installing/.test(${row('claude')}) && /Waiting/.test(${row('codex')})`, 20000);
  await until('what is there is not installed again', `/Ready/.test(${row('devin')})`, 15000); await w.shot('setup-running');
  await until('Claude is ready', `/Ready|not signed in/.test(${row('claude')})`, 20000);
  await until('says why Codex failed', `/No connection to the server/.test(${row('codex')}) && /Try again/.test(${row('codex')})`, 20000); await w.shot('setup-failed');
  await press('.setup [data-agent="codex"]', 'Try again'); await until('Codex is ready', `/Ready|not signed in/.test(${row('codex')})`, 25000);
  await until('remembers that it was done', `localStorage.getItem('set-up') === 'true'`);
  // Later starts leave a missing agent alone and offer it in Settings.
  rmSync(process.env.AIO_CODEX, { force: true }); await js(`location.reload()`); await sleep(1500);
  await until('no second setup', `/Choose a project folder to start/.test(${id('scroll')}.innerText) && !document.querySelector('.setup')`, 15000);
  await js(`${id('open-settings')}.click()`); await press('.settings-list', 'Providers'); await press('.provider-list', 'Codex');
  await until('offers to install it', `/Not installed/.test(document.querySelector('.provider').innerText)`); await w.shot('setup-provider');
  await press('.provider', 'Install'); await until('installed from there', `!/Not installed|Installing/.test(document.querySelector('.provider').innerText)`, 25000);
  await until('no error message', `${id('banner')}.hidden`);
} catch (e) { code = 1; console.log(String(e.message)); await w.shot('failed-setup'); }
console.log('console errors:', w.errors, '| exit', await w.close());
process.exit(code || w.errors.length);
