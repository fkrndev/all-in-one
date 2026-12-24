// The dictation button. Uses a stand-in for Chrome by default. For the real Chrome and Google without a microphone:
//   REAL_CHROME=1 AIO_CHROME_ARGS="--use-fake-device-for-media-stream|--use-file-for-fake-audio-capture=suara.wav" node tests/window/run.mjs dictate
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

const real = Boolean(process.env.REAL_CHROME), notes = `${process.argv[3]}\\chrome.log`;
process.env.FAKE_CHROME_LOG = notes;
rmSync(notes, { force: true });
const h = await start('tes u'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const state = `${id('dictate')}.dataset.state`, value = `${id('input')}.value`, users = `document.querySelectorAll('#scroll .user').length`;
await h.run(async () => {
  await js(`['dictation-agreed', 'dictation-language', 'agent', 'saved'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('ready for use', `!${id('dictate')}.disabled && ${state} === 'off' && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('told first where the voice is sent', `/sends your voice to Google/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); await sleep(300);
  ok('does not turn on without consent', await js(`${state} === 'off'`) && !existsSync(notes));
  if (real) await js(`localStorage.setItem('dictation-language', '"en-US"')`);
  await click('#dictate'); await until('asks for consent again', `!!document.querySelector('.dialog [type=submit]')`); const t0 = Date.now(); await js(`document.querySelector('.dialog [type=submit]').click()`);
  await until('the microphone is on', `${state} === 'on'`, 20000); console.log(`     ready after ${Date.now() - t0} ms`); await h.shot('dikte');
  if (real) {
    await until('Google\'s text appears while speaking', `/project/i.test(${value})`, 20000); await sleep(4000); await click('#dictate'); await until('finished', `${state} === 'off'`, 8000);
    console.log(`     result: ${await js(value)}`); ok('the content is right', await js(`/open the project folder/i.test(${value})`)); await js(`${id('input')}.value = ''`); return;
  }
  await until('text appears while speaking', `${value} === 'tolong perbaiki halaman log'`); await key('Enter'); await until('Enter ends dictation instead of sending', `${state} === 'off' && ${value} === 'tolong perbaiki halaman login' && ${users} === 0`);
  await type(' sekarang'); ok('can be edited afterwards', await js(`${value} === 'tolong perbaiki halaman login sekarang'`));
  await js(`(()=>{const i=${id('input')};i.value='awal akhir';i.setSelectionRange(4,4)})()`); await key('m', 'KeyM', 2); await until('Ctrl+M inserts at the cursor', `${value} === 'awal tolong perbaiki halaman log akhir'`); await key('Escape'); await until('Esc ends it', `${state} === 'off' && ${value} === 'awal tolong perbaiki halaman login akhir'`);
  await js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`); await click('#dictate'); await until('on again', `${state} === 'on' && ${value} !== ''`); await js(`${id('send')}.click()`); await until('the send button ends dictation first', `${state} === 'off' && ${users} === 0`); await key('Enter'); await until('and then it is sent', `${idle} && ${users} === 1 && ${h.text}.includes('tolong perbaiki halaman login')`);
  await click('#more'); await h.item('Settings'); await js(`(()=>{const s=document.querySelector('.settings select');s.value='en-US';s.onchange()})()`); await click('#new'); await until('new session', `!document.querySelector('.settings') && ${id('title')}.textContent === 'New session' && ${id('scroll')}.contains(document.querySelector('.log')) && ${users} === 0 && !${id('dictate')}.disabled && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('is on', `${state} === 'on'`); ok('the language follows Settings', /mulai id-ID true/.test(readFileSync(notes, 'utf8')) && /mulai en-US true/.test(readFileSync(notes, 'utf8')));
  await js(`(${h.mine}).querySelector('.open').click()`); await until('switching sessions turns the microphone off', `${state} === 'off'`); ok('Chrome is closed every time', readFileSync(notes, 'utf8').match(/mulai/g).length === readFileSync(notes, 'utf8').match(/selesai|ditinggal/g).length);
});
