// Dictation on this computer. With the real model, if it was downloaded:  REAL_SPEECH=sentence.wav node tests/window/run.mjs speech
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

const real = process.env.REAL_SPEECH, dir = process.argv[3];
process.env.AIO_CHROME = 'must-not-be-used';
if (real) process.env.AIO_SPOKEN = real;
else {
  process.env.AIO_SPEECH = join(import.meta.dirname, '..', 'fake-whisper.cmd');
  // Six seconds of voice, a pause, and two more.
  const sound = [[0.5, 0], [6, 0.3], [1, 0], [2, 0.3]].flatMap(([seconds, volume]) => Array.from({ length: seconds * 16000 }, (_, i) => Math.round(Math.sin(i / 5) * volume * 32767))), wav = Buffer.alloc(44 + sound.length * 2);
  sound.forEach((s, i) => wav.writeInt16LE(s, 44 + i * 2)); writeFileSync(process.env.AIO_SPOKEN = `${dir}\\spoken.wav`, wav);
}
const h = await start('test speech'), { until, js, id, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const state = `${id('dictate')}.dataset.state`, value = `${id('input')}.value`, row = `[...document.querySelectorAll('.settings .item')].find((x) => /^Where speech/.test(x.innerText))`;
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'open-turns', 'dictation-agreed', 'dictation-local', 'dictation-language'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('dictate')}.disabled && !!document.querySelector('#options .model')`, 20000);
  await click('#more'); await h.item('Settings'); await until('Google at first', `/sends your voice to Google/.test(${row}?.innerText)`); await js(`(() => { const s = ${row}.querySelector('select'); s.value = 'local'; s.onchange(); })()`); await until('says what changes', `/stays on this computer/.test(${row}.innerText)`); await js(`${row}.scrollIntoView()`); await h.shot('speech-settings');
  await js(`${id('new')}.click()`); await until('back', `!document.querySelector('.settings') && !${id('dictate')}.disabled`); const t = Date.now(); await click('#dictate'); await until('listens at once, without asking about Google', `${state} === 'on' && !document.querySelector('.dialog')`, 5000);
  if (real) { await until('real words', `${value}.replace('…', '').trim().length > 10`, 60000); console.log('first words after', Date.now() - t, 'ms'); await click('#dictate'); await until('finished', `${state} === 'off'`, 60000); console.log('RESULT:', await js(value)); }
  else {
    await until('text while it goes on', `/^part 1 \\(id, \\d+ s\\)\\./.test(${value}) && ${state} === 'on'`, 15000); await h.shot('speech'); await sleep(2200); await click('#dictate');
    await until('the last words come after stopping', `${state} === 'off' && /^part 1 \\(id, [67] s\\)\\. part 2 \\(id, [23] s\\)\\.$/.test(${value})`, 10000); ok('no mark is left', await js(`!${value}.includes('…')`));
  }
  await js(`${id('input')}.value = ''; ['dictation-local', 'agent'].forEach((k) => localStorage.removeItem(k))`);
});
