import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('tes n'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = async (t, gone = true) => { await type(t); await key('Enter'); if (gone) await away(true); }, away = (x) => js(x ? `window.__TAURI__.event.emit('tauri://blur')` : `window.dispatchEvent(new PointerEvent('pointermove', { movementX: 5 }))`);
const beeps = () => js('window.beeps'), ok = (name, yes, info = '') => { if (!yes) throw new Error('GAGAL: ' + name + ' ' + info); console.log('OK  ', name, info); };
await h.run(async () => {
  // Tanpa suara supaya tidak mengganggu. Notifikasi hanya untuk giliran pertama, karena mengekliknya menghentikan alarm.
  // Setiap pemutaran suara membangunkan perangkat suara tepat satu kali; `disconnect` berarti diredam lebih awal.
  await js(`['notify-sound','notify-urgent','notify-done','notify-toast'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('notify-volume', '0'); window.beeps = window.muted = 0; const wake = AudioContext.prototype.resume, off = AudioNode.prototype.disconnect; AudioContext.prototype.resume = function () { window.beeps++; return wake.call(this); }; AudioNode.prototype.disconnect = function (...a) { window.muted++; return off.apply(this, a); }; true`);
  await js(`window.__TAURI__.window.getCurrentWindow().minimize()`); await sleep(800);
  await away(true); await send('halo'); await until('giliran selesai', `${idle} && /halo/.test(${h.text})`); await sleep(300); ok('tugas selesai: bunyi sekali', await beeps() === 1, await beeps()); await sleep(4500); ok('tidak berulang', await beeps() === 1);
  await js(`localStorage.setItem('notify-toast', 'false')`);
  await send('WORK'); await until('kartu izin', `!!document.querySelector('.ask .primary')`); await sleep(11000); let n = await beeps(); ok('butuh izin: berbunyi berulang seperti alarm', n >= 3, n); const muted = await js('window.muted');
  await js(`window.__TAURI__.event.emit('tauri://focus')`); await js(`window.dispatchEvent(new PointerEvent('pointermove'))`); n = await beeps(); await sleep(9500); ok('sinyal fokus palsu tidak menghentikan alarm', await beeps() > n);
  await away(false); n = await beeps(); await sleep(9500); ok('berhenti begitu All in One Code dibuka', await beeps() === n && await js('window.muted') > muted); await js(`document.querySelector('.ask .primary').click()`); await until('selesai', idle); await sleep(300); ok('sedang dilihat: cukup bunyi sekali', await beeps() === n + 1, await beeps());
  await away(true); n = await beeps(); await send('ASKME'); await until('Devin bertanya', `${idle} && /Which one/.test(${h.text})`); await sleep(10000); ok('pertanyaan AI: berbunyi berulang', await beeps() >= n + 2, await beeps() - n);
  await away(false); await away(true); n = await beeps(); await send('QUOTA'); await until('galat', `${idle} && !!document.querySelector('.note.error')`); await sleep(10000); ok('kuota habis: berbunyi berulang', await beeps() >= n + 2); await away(false);
  await away(true); await send('SLOW'); await until('bekerja', `${id('send')}.dataset.stops === 'true'`); n = await beeps(); await js(`${id('send')}.click()`); await until('dihentikan', idle); await sleep(500); ok('dihentikan sendiri: senyap', await beeps() === n);
  await js(`window.__TAURI__.event.emit('open-session', document.querySelector('.none')?.id ?? 'tidak-ada')`); ok('tidak ada galat notifikasi', await js(`${id('banner')}.hidden`), await js(`${id('banner')}.innerText`));
  await h.click('#more'); await h.item('Settings'); await until('halaman Settings, 10 suara, bawaan paling empuk', `document.querySelectorAll('.tune').length === 10 && [...document.querySelectorAll('.tune :checked')].map((x) => x.value).join() === 'ringtone-023,soft-muted'`);
  n = await beeps(); await js(`document.querySelectorAll('.tune')[2].querySelector('button').click()`); await sleep(300); ok('tombol coba berbunyi tanpa mengganti pilihan', await beeps() === n + 1 && await js(`document.querySelector('.tune :checked').value`) === 'ringtone-023');
  await js(`document.querySelectorAll('.tune input')[6].click()`); await sleep(300); ok('memilih suara menyimpan dan memutarnya', await beeps() === n + 2 && await js(`localStorage.getItem('notify-done')`) === '"soft-notification-1"'); await h.shot('settings');
  await js(`document.querySelector('.settings .switch').click()`); ok('pilihan ringtone mati saat suara mati', await js(`document.querySelector('.tunes').disabled`)); n = await beeps(); await away(true); await send('halo lagi'); await until('selesai lagi', `${idle} && /halo lagi/.test(${h.text})`); await sleep(500); ok('suara dimatikan: senyap', await beeps() === n);
  await js(`['sound','done','toast','volume'].forEach((k) => localStorage.removeItem('notify-' + k))`);
});
