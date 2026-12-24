// Login harus bisa dilakukan sebelum ada folder proyek yang dibuka.
import { rmSync } from 'node:fs';
import { launch } from './cdp.mjs';

rmSync(process.env.FAKE_CLAUDE_STATE, { force: true });
const [exe, dir] = process.argv.slice(2), w = await launch(exe, '', dir), { js, until } = w, id = (x) => `document.getElementById('${x}')`;
let code = 0;
try {
  await until('siap', `!!${id('account')}.onclick`);
  await js(`(localStorage.clear(), localStorage.setItem('notify-volume', '0'), localStorage.setItem('notify-toast', 'false'), location.reload())`);
  await new Promise((r) => setTimeout(r, 1000));
  await until('tanpa folder', `/Choose a project folder to start/.test(document.querySelector('#scroll')?.innerText) && ${id('input')}.disabled`);
  await js(`${id('account')}.click()`);
  await until('menu akun', `/Switch Claude account/.test(document.querySelector('.menu')?.innerText)`);
  await js(`[...document.querySelectorAll('.menu button')].find((b) => /Claude account/.test(b.textContent)).click()`);
  await until('login berjalan di terminal', `/auth login[^]*Login successful/.test(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText.replace(/\\u00a0/g, ' '))`, 20000);
  await until('tidak ada pesan galat', `${id('banner')}.hidden`);
  await until('akun baru terbaca', `(${id('account')}.click(), /baru@example/.test([...document.querySelectorAll('.menu button')].map((b) => b.title).join()))`, 15000);
  await w.shot('login-tanpa-folder');
} catch (e) { code = 1; console.log(String(e.message)); await w.shot('gagal-login'); }
console.log('galat konsol:', w.errors, '| keluar', await w.close());
process.exit(code || w.errors.length);
