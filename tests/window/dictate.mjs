// The dictation button. Uses a stand-in for Chrome by default. For the real Chrome and Google without a microphone:
//   REAL_CHROME=1 AIO_CHROME_ARGS="--use-fake-device-for-media-stream|--use-file-for-fake-audio-capture=suara.wav" node tests/window/run.mjs dictate
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

const real = Boolean(process.env.REAL_CHROME), notes = `${process.argv[3]}\\chrome.log`;
process.env.FAKE_CHROME_LOG = notes;
const allowed = `${process.argv[3]}\\microphone.txt`;
if (!real) { process.env.AIO_MICROPHONE = allowed; writeFileSync(allowed, 'Allow'); }
rmSync(notes, { force: true });
const h = await start('test u'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const state = `${id('dictate')}.dataset.state`, value = `${id('input')}.value`, users = `document.querySelectorAll('#scroll .user').length`;
await h.run(async () => {
  await js(`['dictation-agreed', 'dictation-language', 'agent', 'saved'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('ready for use', `!${id('dictate')}.disabled && ${state} === 'off' && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('told first where the voice is sent', `/sends your voice to Google/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); await sleep(300);
  ok('does not turn on without consent', await js(`${state} === 'off'`) && !existsSync(notes));
  if (real) await js(`localStorage.setItem('dictation-language', '"en-US"')`);
  await click('#dictate'); await until('asks for consent again', `!!document.querySelector('.dialog [type=submit]')`); const t0 = Date.now(); await js(`document.querySelector('.dialog [type=submit]').click()`);
  await until('the microphone is on', `${state} === 'on'`, 20000); console.log(`     ready after ${Date.now() - t0} ms`); await h.shot('dictation');
  if (real) {
    await until('Google\'s text appears while speaking', `/project/i.test(${value})`, 20000); await sleep(4000); await click('#dictate'); await until('finished', `${state} === 'off'`, 8000);
    console.log(`     result: ${await js(value)}`); ok('the content is right', await js(`/open the project folder/i.test(${value})`)); await js(`${id('input')}.value = ''`); return;
  }
  await until('text appears while speaking', `${value} === 'please fix the log'`);
  // The wave follows the voice: its bars are not all as low as in silence.
  const drawn = `(() => { const c = ${id('wave')}, { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); let tall = 0; for (let y = 0; y < c.height; y++) { for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 60) { tall++; break; } } return tall / c.height; })()`;
  await sleep(2500); ok('the wave follows the voice', await js(`${drawn} > 0.35`)); const rows = await js(`['input', 'wave', 'dictate', 'send'].map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return [r.top, r.left, r.width].map(Math.round); })`); ok(`the text is above the wave ${JSON.stringify(rows)}`, rows[0][0] < rows[1][0] - 15 && rows[1][2] > 400 && rows[2][1] > rows[1][1] && rows[3][1] > rows[2][1]); await h.shot('wave');
   await key('Enter'); await until('Enter ends dictation instead of sending', `${state} === 'off' && ${value} === 'please fix the login' && ${users} === 0`); ok('the box is as before', await js(`getComputedStyle(${id('wave')}).display === 'none' && !document.querySelector('.dictating')`));
  await type(' now'); ok('can be edited afterwards', await js(`${value} === 'please fix the login now'`));
  await js(`(()=>{const i=${id('input')};i.value='initial end';i.setSelectionRange(7,7)})()`); await key('m', 'KeyM', 2); await until('Ctrl+M inserts at the cursor', `${value} === 'initial please fix the log end'`); await key('Escape'); await until('Esc ends it', `${state} === 'off' && ${value} === 'initial please fix the login end'`);
  await js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`); await click('#dictate'); await until('on again', `${state} === 'on' && ${value} !== ''`); await js(`${id('send')}.click()`); await until('the send button sends it with the last words', `${state} === 'off' && ${idle} && ${users} === 1 && ${h.text}.includes('please fix the login')`);
  await click('#more'); await h.item('Settings'); await js(`(()=>{const s=document.querySelector('.settings select[aria-label="Dictation language"]');s.value='en-US';s.onchange()})()`); await click('#new'); await until('new session', `!document.querySelector('.settings') && ${id('title')}.textContent === 'New session' && ${id('scroll')}.contains(document.querySelector('.log')) && ${users} === 0 && !${id('dictate')}.disabled && !!document.querySelector('#options .model')`);
  await click('#dictate'); await until('is on', `${state} === 'on'`); ok('the language follows Settings', /start id-ID true/.test(readFileSync(notes, 'utf8')) && /start en-US true/.test(readFileSync(notes, 'utf8')));
  const banner = `document.getElementById('banner')`; await click('#dictate'); await until('off again', `${state} === 'off'`); writeFileSync(allowed, 'Deny'); await click('#dictate'); await until('Windows blocks it, with a way out', `${state} === 'off' && !${banner}.hidden && /Windows does not let desktop apps[^]*Open microphone settings/.test(${banner}.innerText)`); await h.shot('microphone');
  await js(`[...${banner}.querySelectorAll('button')].find((b) => /Open/.test(b.textContent)).click()`); await until('says which switch', `/Let desktop apps access your microphone/.test(${banner}.innerText)`); ok('the page was opened', readFileSync(allowed, 'utf8') === 'Deny, opened'); await sleep(1500); ok('waits for the user', await js(`${state} === 'off'`)); writeFileSync(allowed, 'Allow'); await until('starts by itself once it is allowed', `${state} === 'on' && ${banner}.hidden`);
  await js(`(${h.mine}).querySelector('.open').click()`); await until('switching sessions turns the microphone off', `${state} === 'off'`); ok('Chrome is closed every time', readFileSync(notes, 'utf8').match(/start/g).length === readFileSync(notes, 'utf8').match(/finished|left/g).length);
});
