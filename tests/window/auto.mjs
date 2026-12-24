import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true }); rmSync(`${process.env.FAKE_DEVIN_STATE}.version`, { force: true });
const h = await start('tes o'), { until, js, id, key, type, shot, idle, text } = h, log = `document.querySelector('.log').innerText`, users = `document.querySelectorAll('.user').length`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), notes = `[...document.querySelectorAll('.note')].filter((n) => /Background task finished/.test(n.textContent)).length`;
const send = async (t) => { await type(t); await key('Enter'); }, toggle = `document.querySelector('#environment .row .switch')`;
await h.run(async () => {
  await js(`localStorage.removeItem('auto-continue')`);
  await send('BACKGROUND satu'); await until('giliran pertama selesai', `${idle} && ${text}.includes('BACKGROUND satu')`); await until('sakelar tampil dan menyala', `${toggle}?.ariaChecked === 'true'`);
  await until('Devin dikabari otomatis', `${notes} === 1 && ${log}.includes('npm run build (exit 2)')`, 10000); await until('Devin melanjutkan sendiri dengan hasilnya', `${idle} && ${text}.includes('Exit code: 2') && ${text}.includes('npm run build output') && ${users} === 1`); await shot('otomatis');
  await js(`document.querySelector('#environment .stop').click()`); await until('dihentikan pengguna', `!document.querySelector('#environment .stop')`); await sleep(2200); await until('stop manual tidak memicu apa pun', `${notes} === 1 && ${idle}`);
  await send('BACKGROUND SLOW dua'); await until('sedang bekerja', `${id('send')}.dataset.stops === 'true'`); await h.click('#send'); await until('giliran dihentikan', `${idle} && /Stopped/.test(${log})`); await sleep(4500); await until('setelah Stop, Devin tidak dijalankan lagi', `${notes} === 1 && ${idle}`);
  await send('BACKGROUND SLOW tiga'); await until('selesai di tengah giliran: masuk giliran yang sama', `${notes} === 2 && ${id('send')}.dataset.stops === 'true'`, 12000); await h.click('#send'); await until('berhenti', idle);
  await js(`${toggle}.click()`); await until('sakelar mati', `${toggle}.ariaChecked === 'false'`); await send('BACKGROUND empat'); await until('giliran', `${idle} && ${text}.includes('BACKGROUND empat')`); await sleep(4500); await until('sakelar mati: tidak ada kabar otomatis', `${notes} === 2`); await js(`${toggle}.click()`);
  await js(`location.reload()`); await sleep(800); await until('dibuka ulang', `(${h.mine})?.querySelector('.open') && !${id('input')}.disabled`); await js(`(${h.mine}).querySelector('.open').click()`); await until('riwayat: kabar otomatis bukan gelembung pengguna', `${users} === 4 && ${notes} === 2`);
  await send('LOOP'); await until('putaran dihentikan setelah 10 giliran', `/Paused after 10 automatic turns/.test(${log}) && ${idle}`, 40000); const n = await js(notes); if (n !== 12) throw new Error('jumlah kabar: ' + n); await sleep(2500); await until('tetap berhenti', `${notes} === 12`);
});
