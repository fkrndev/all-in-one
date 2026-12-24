// Tombol dikte. Bawaannya memakai Chrome tiruan. Untuk Chrome dan Google asli tanpa mikrofon:
//   REAL_CHROME=1 AIO_CHROME_ARGS="--use-fake-device-for-media-stream|--use-file-for-fake-audio-capture=suara.wav" node tests/window/run.mjs dictate
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

const real = Boolean(process.env.REAL_CHROME), notes = `${process.argv[3]}\\chrome.log`;
process.env.FAKE_CHROME_LOG = notes;
rmSync(notes, { force: true });
const h = await start('tes u'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const state = `${id('dictate')}.dataset.state`, value = `${id('input')}.value`, users = `document.querySelectorAll('#scroll .user').length`;
await h.run(async () => {
  await js(`['dictation-agreed', 'dictation-language', 'agent', 'saved'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('siap dipakai', `!${id('dictate')}.disabled && ${state} === 'off' && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('diberi tahu dulu ke mana suaranya dikirim', `/sends your voice to Google/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); await sleep(300);
  ok('tidak menyala tanpa persetujuan', await js(`${state} === 'off'`) && !existsSync(notes));
  if (real) await js(`localStorage.setItem('dictation-language', '"en-US"')`);
  await click('#dictate'); await until('minta persetujuan lagi', `!!document.querySelector('.dialog [type=submit]')`); const t0 = Date.now(); await js(`document.querySelector('.dialog [type=submit]').click()`);
  await until('mikrofon menyala', `${state} === 'on'`, 20000); console.log(`     siap setelah ${Date.now() - t0} ms`); await h.shot('dikte');
  if (real) {
    await until('teks dari Google muncul selagi bicara', `/project/i.test(${value})`, 20000); await sleep(4000); await click('#dictate'); await until('selesai', `${state} === 'off'`, 8000);
    console.log(`     hasil: ${await js(value)}`); ok('isinya benar', await js(`/open the project folder/i.test(${value})`)); await js(`${id('input')}.value = ''`); return;
  }
  await until('teks muncul selagi bicara', `${value} === 'tolong perbaiki halaman log'`); await key('Enter'); await until('Enter menutup dikte, bukan mengirim', `${state} === 'off' && ${value} === 'tolong perbaiki halaman login' && ${users} === 0`);
  await type(' sekarang'); ok('bisa disunting sesudahnya', await js(`${value} === 'tolong perbaiki halaman login sekarang'`));
  await js(`(()=>{const i=${id('input')};i.value='awal akhir';i.setSelectionRange(4,4)})()`); await key('m', 'KeyM', 2); await until('Ctrl+M menyisipkan di posisi kursor', `${value} === 'awal tolong perbaiki halaman log akhir'`); await key('Escape'); await until('Esc selesai', `${state} === 'off' && ${value} === 'awal tolong perbaiki halaman login akhir'`);
  await js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`); await click('#dictate'); await until('menyala lagi', `${state} === 'on' && ${value} !== ''`); await js(`${id('send')}.click()`); await until('tombol kirim menutup diktenya dulu', `${state} === 'off' && ${users} === 0`); await key('Enter'); await until('lalu terkirim', `${idle} && ${users} === 1 && ${h.text}.includes('tolong perbaiki halaman login')`);
  await click('#more'); await h.item('Settings'); await js(`(()=>{const s=document.querySelector('.settings select');s.value='en-US';s.onchange()})()`); await click('#new'); await until('sesi baru', `!document.querySelector('.settings') && ${id('title')}.textContent === 'New session' && ${id('scroll')}.contains(document.querySelector('.log')) && ${users} === 0 && !${id('dictate')}.disabled && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('menyala', `${state} === 'on'`); ok('bahasa mengikuti Settings', /mulai id-ID true/.test(readFileSync(notes, 'utf8')) && /mulai en-US true/.test(readFileSync(notes, 'utf8')));
  await js(`(${h.mine}).querySelector('.open').click()`); await until('pindah sesi mematikan mikrofon', `${state} === 'off'`); ok('Chrome ditutup setiap kali', readFileSync(notes, 'utf8').match(/mulai/g).length === readFileSync(notes, 'utf8').match(/selesai|ditinggal/g).length);
});
