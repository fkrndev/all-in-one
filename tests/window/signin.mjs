// Signing in must be possible before any project folder is open.
import { rmSync } from 'node:fs';
import { launch } from './cdp.mjs';

rmSync(process.env.FAKE_CLAUDE_STATE, { force: true });
const [exe, dir] = process.argv.slice(2), w = await launch(exe, '', dir), { js, until } = w, id = (x) => `document.getElementById('${x}')`;
let code = 0;
try {
  await until('ready', `!!${id('open-settings')}.onclick`);
  await js(`(localStorage.clear(), localStorage.setItem('notify-volume', '0'), localStorage.setItem('notify-toast', 'false'), location.reload())`);
  await new Promise((r) => setTimeout(r, 1000));
  await until('without a folder', `/Choose a project folder to start/.test(document.querySelector('#scroll')?.innerText) && ${id('input')}.disabled`);
  const pick = (box, label) => js(`[...document.querySelectorAll('${box} button')].find((b) => (b.querySelector('strong') ?? b).textContent === '${label}').click()`), page = `document.querySelector('.providers')?.innerText`;
  await js(`${id('open-settings')}.click()`); await pick('.settings-list', 'Providers');
  await until('both accounts show', `/Devin\\s+Pro[^]*Claude\\s+Pro/.test(${page})`);
  await pick('.provider-list', 'Claude'); await w.shot('akun');
  await pick('.provider', 'Sign out'); await until('asks for confirmation', `/Sign out of Claude\\?[^]*test@example\\.com[^]*Your sessions stay here[^]*billed per use/.test(document.querySelector('.dialog')?.innerText)`);
  await js(`document.querySelector('.dialog .danger-fill').click()`);
  await until('signed out', `/API key · billed per use/.test(${page})`, 15000);
  await pick('.provider', 'Use a subscription');
  await until('the sign-in runs in the terminal', `/auth login[^]*Login successful/.test(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText.replace(/\\u00a0/g, ' '))`, 20000);
  await until('no error message', `${id('banner')}.hidden`);
  await until('the new account is read', `/added@example/.test(${page})`, 15000);
  await w.shot('login-without-folder');
} catch (e) { code = 1; console.log(String(e.message)); await w.shot('failed-login'); }
console.log('console errors:', w.errors, '| exit', await w.close());
process.exit(code || w.errors.length);
