// Call transcripts with a stand-in for Chrome, and the Duplicate menu entry.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

const notes = `${process.argv[3]}\\chrome-call.log`; process.env.FAKE_CHROME_LOG = notes;
for (const file of [notes, process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes panggilan'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const call = `(document.querySelector('.call')?.innerText ?? '')`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, press = (label) => js(`[...document.querySelectorAll('.call button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`), submit = () => js(`document.querySelector('.dialog [type=submit]').click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'dictation-language'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('mulai'); await key('Enter'); await until('the session has content', `${idle} && ${h.text}.includes('mulai')`);
  await js(`(${h.mine}).querySelector('.act[title="More"]').click()`); await h.item('Duplicate'); await until('its copy is open', `${id('title')}.textContent === 'mulai (2)' && ${h.text}.includes('mulai')`); await until('the original is still there', `[...(${h.mine}).querySelectorAll('.open')].map((x) => x.textContent).sort().join() === 'mulai,mulai (2)'`);
  await click('#attach'); await h.item('Write down a call'); await until('explained and asked first', `/sent to Google[^]*Ask them first/.test(${dialog})`); await js(`[...document.querySelectorAll('.dialog [type=button]')].at(-1).click()`); await sleep(300); ok('does not start without consent', !existsSync(notes) && await js(`${id('calling')}.hidden`));
  await press('Start'); await until('asked again', `!!${dialog}`); await submit(); await until('speakers are kept apart', `/Listening to the call[^]*Others · \\d\\d:\\d\\d\\s*Kita rilis hari Kamis\\. Setuju\\?\\s*You · \\d\\d:\\d\\d\\s*Setuju, saya siapkan catatannya\\.[^]*terima ka/.test(${call}) && !${id('calling')}.hidden`, 15000); await h.shot('panggilan'); ok('computer sound reaches the recognizer', /suara application\/octet-stream mikrofon true/.test(readFileSync(notes, 'utf8')));
  await press('Stop'); await until('the last words are included', `/Finished[^]*Terima kasih\\./.test(${call}) && ${id('calling')}.hidden`); await press('Add to message'); await until('attached to the message', `/Call \\d{4}-/.test(${id('chips')}.innerText)`);
  await press('Delete'); await until('asked', `!!${dialog}`); await submit(); await until('gone now', `/Not listening/.test(${call})`); ok('Chrome is closed', /selesai/.test(readFileSync(notes, 'utf8')));
});
