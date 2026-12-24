import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true }); rmSync(`${process.env.FAKE_DEVIN_STATE}.version`, { force: true });
const h = await start('tes o'), { until, js, id, key, type, shot, idle, text } = h, log = `document.querySelector('.log').innerText`, users = `document.querySelectorAll('.user').length`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), notes = `[...document.querySelectorAll('.note')].filter((n) => /Background task finished/.test(n.textContent)).length`;
const send = async (t) => { await type(t); await key('Enter'); }, toggle = `document.querySelector('#environment .row .switch')`;
await h.run(async () => {
  await js(`localStorage.removeItem('auto-continue')`);
  await send('BACKGROUND satu'); await until('first turn finished', `${idle} && ${text}.includes('BACKGROUND satu')`); await until('the switch is there and on', `${toggle}?.ariaChecked === 'true'`);
  await until('Devin is told automatically', `${notes} === 1 && ${log}.includes('npm run build (exit 2)')`, 10000); await until('Devin continues by itself with the result', `${idle} && ${text}.includes('Exit code: 2') && ${text}.includes('npm run build output') && ${users} === 1`); await shot('otomatis');
  await js(`document.querySelector('#environment .stop').click()`); await until('stopped by the user', `!document.querySelector('#environment .stop')`); await sleep(2200); await until('a manual stop triggers nothing', `${notes} === 1 && ${idle}`);
  await send('BACKGROUND SLOW dua'); await until('is working', `${id('send')}.dataset.stops === 'true'`); await h.click('#send'); await until('turn stopped', `${idle} && /Stopped/.test(${log})`); await sleep(4500); await until('after Stop, Devin is not started again', `${notes} === 1 && ${idle}`);
  await send('BACKGROUND SLOW tiga'); await until('ends during a turn: joins the same turn', `${notes} === 2 && ${id('send')}.dataset.stops === 'true'`, 12000); await h.click('#send'); await until('stopped here', idle);
  await js(`${toggle}.click()`); await until('switch off', `${toggle}.ariaChecked === 'false'`); await send('BACKGROUND empat'); await until('turn', `${idle} && ${text}.includes('BACKGROUND empat')`); await sleep(4500); await until('switch off: nothing is sent automatically', `${notes} === 2`); await js(`${toggle}.click()`);
  await js(`location.reload()`); await sleep(800); await until('opened again', `(${h.mine})?.querySelector('.open') && !${id('input')}.disabled`); await js(`(${h.mine}).querySelector('.open').click()`); await until('history: automatic news is not a user bubble', `${users} === 4 && ${notes} === 2`);
  await send('LOOP'); await until('the loop stops after 10 turns', `/Paused after 10 automatic turns/.test(${log}) && ${idle}`, 40000); const n = await js(notes); if (n !== 12) throw new Error('amount of news: ' + n); await sleep(2500); await until('stays stopped', `${notes} === 12`);
});
