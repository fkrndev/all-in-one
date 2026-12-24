// Devin versi baru bangun sendiri setelah perintah latarnya selesai, dan update dari halaman Settings.
import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true }); rmSync(`${process.env.FAKE_DEVIN_STATE}.version`, { force: true });
const h = await start('tes bangun'), { until, js, id, key, type, idle, text } = h, log = `document.querySelector('.log').innerText`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), told = `[...document.querySelectorAll('.note')].filter((n) => /Background task finished/.test(n.textContent)).length`;
const send = async (t) => { await type(t); await key('Enter'); }, row = `[...document.querySelectorAll('.settings .item')].find((x) => x.querySelector('strong').textContent === 'Devin command line')`;
await h.run(async () => {
  await js(`['auto-continue', 'devin-wakes'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('patience', '3000')`); await js('location.reload()'); await sleep(800); await until('dibuka ulang', `!!document.querySelector('#options .model') && !${id('input')}.disabled`);
  await key(',', 'Comma', 2); await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`); await until('versi tampil', `/Version 3000\\.17\\.16/.test((${row})?.textContent)`);
  await js(`(${row}).querySelector('button').click()`); await until('versi baru terbaca', `/Version 3000\\.18\\.2/.test((${row})?.textContent)`, 40000);
  await js(`${id('new')}.click()`); await until('kembali ke sesi', `!!document.querySelector('.log')`); await sleep(1500);
  await send('BACKGROUND WAKE satu'); await until('giliran pertama selesai', `${idle} && ${text}.includes('BACKGROUND WAKE satu')`);
  await until('Devin bangun sendiri dan terlihat bekerja', `/Devin continued by itself/.test(${log}) && ${id('send')}.dataset.stops === 'true'`, 10000); await until('giliran sendirinya selesai', `${idle} && ${text}.includes('Woke up by myself.')`, 12000);
  await sleep(4500); if (await js(told) !== 0) throw new Error('Devin dikabari padahal sudah bangun sendiri'); console.log('ok   tidak dikabari dua kali');
  await js(`localStorage.removeItem('devin-wakes')`); await send('BACKGROUND dua'); await until('tidak bangun: kabar cadangan tetap dikirim', `${told} === 1 && ${idle} && ${text}.includes('Exit code: 2')`, 15000);
});
