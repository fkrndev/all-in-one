// Jawaban yang terpotong batas token dilanjutkan sendiri, dan berhenti kalau terus terpotong.
import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('tes potong'), { until, js, id, key, type, idle } = h, log = `document.querySelector('.log').innerText`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, notes = `[...document.querySelectorAll('.note')].filter((n) => /cut off at the output limit\\. Continuing/.test(n.textContent)).length`;
await h.run(async () => {
  await js(`['resume', 'agent', 'saved'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('siap', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await send('POTONG 2'); await until('dilanjutkan sendiri sampai selesai', `${idle} && ${notes} === 2 && /Echo:[^]*Continue from where it stopped/.test(${log})`); ok('bukan pesan dari pengguna', await js(`document.querySelectorAll('.user').length`) === 1);
  await send('POTONG 9'); await until('berhenti setelah tiga kali', `${idle} && ${notes} === 5 && /hit the limit 4 times in a row[^]*going around in circles/.test(${log})`); await sleep(1500); ok('tidak berputar terus', await js(notes) === 5); await h.shot('potong');
  await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('tetap bisa dilanjutkan', `${idle} && ${notes} > 5`);
  await js(`localStorage.setItem('resume', 'false')`); await send('POTONG 1'); await until('dimatikan: hanya diberi tahu', `${idle} && /The answer was cut off because it reached the output limit/.test(${log})`); await js(`localStorage.removeItem('resume')`);
});
