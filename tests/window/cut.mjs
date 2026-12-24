// Answers cut off at the token limit are continued automatically, and that stops when it keeps happening.
import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('tes potong'), { until, js, id, key, type, idle } = h, log = `document.querySelector('.log').innerText`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, notes = `[...document.querySelectorAll('.note')].filter((n) => /cut off at the output limit\\. Continuing/.test(n.textContent)).length`;
await h.run(async () => {
  await js(`['resume', 'agent', 'saved'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await send('POTONG 2'); await until('continued by itself until it was done', `${idle} && ${notes} === 2 && /Echo:[^]*Continue from where it stopped/.test(${log})`); ok('not a message from the user', await js(`document.querySelectorAll('.user').length`) === 1);
  await send('POTONG 9'); await until('stops after three times', `${idle} && ${notes} === 5 && /hit the limit 4 times in a row[^]*going around in circles/.test(${log})`); await sleep(1500); ok('does not go on forever', await js(notes) === 5); await h.shot('potong');
  await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('can still be continued', `${idle} && ${notes} > 5`);
  await js(`localStorage.setItem('resume', 'false')`); await send('POTONG 1'); await until('turned off: only told', `${idle} && /The answer was cut off because it reached the output limit/.test(${log})`); await js(`localStorage.removeItem('resume')`);
});
