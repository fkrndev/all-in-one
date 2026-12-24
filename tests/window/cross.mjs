// Sessions that know about each other: listing, reading, sending messages, and suggested tasks.
import { readFileSync, rmSync } from 'node:fs';
import { connect, disconnect, start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes antar'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, log = `document.querySelector('#scroll .log').innerText`, title = `${id('title')}.textContent`;
const submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), open = (name) => js(`[...(${h.mine}).querySelectorAll('.open')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`), card = (label) => js(`[...document.querySelectorAll('.idea button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'crossing', 'devin-wakes'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  await type('sesi pertama'); await key('Enter'); await until('first session ran', `${idle} && /Echo: sesi pertama/.test(${log})`);
  await click('#new'); await until('new session', `${ready} && ${title} === 'New session'`); await type('sesi kedua'); await key('Enter'); await until('second session ran', `${idle} && /Echo: sesi kedua/.test(${log})`);
  const saved = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((s) => s.title === 'sesi kedua').servers.find((x) => x.name === 'sessions'); ok('Devin gets the tools', saved);
  const agent = connect({ ...saved, env: Object.fromEntries(saved.env.map((e) => [e.name, e.value])) });
  let r = await agent('list', { search: 'pertama' }); const other = r.text.match(/id (\S+): “sesi pertama”/)?.[1]; ok('sees the other session', other && /Devin, in tes antar, idle/.test(r.text), r.text);
  r = await agent('read', { session: other }); ok('reads it without being asked, because it is the same project', /User: sesi pertama[^]*Echo:/.test(r.text) && !await js(dialog), r.text);
  let asked = agent('send', { session: other, message: 'Skemanya berubah' }); await until('the user is asked first', `/Let Devin send messages to “sesi pertama”/.test(${dialog})`); await submit(); r = await asked; ok('sent', /^Sent/.test(r.text), r.text);
  await open('sesi pertama'); await until('appears as a message from another session', `${idle} && document.querySelector('.user .from')?.textContent === 'From “sesi kedua”' && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'Skemanya berubah'`); await h.shot('antarsesi');
  await click('.user .from'); await until('its link opens where it came from', `${title} === 'sesi kedua'`);
  r = await agent('send', { session: other, message: 'SLOW kedua' }); ok('not asked again the next time', /^Sent/.test(r.text)); r = await agent('send', { session: other, message: 'ketiga' }); ok('queued while the other one works', /^Queued/.test(r.text), r.text);
  await open('sesi pertama'); await until('the queue looks tidy', `/Queued\\s*ketiga/.test(${id('queue')}.innerText)`); await until('the queue is worked through', `${idle} && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'ketiga'`, 20000);

  await open('sesi kedua'); const task = { title: 'Perbaiki tes', why: 'Tesnya gagal di Windows.', message: 'Perbaiki tes login' };
  r = await agent('suggest', task); await until('suggestion card', `/Suggested task\\s*Perbaiki tes\\s*Tesnya gagal/.test(document.querySelector('.idea')?.innerText)`); await h.shot('usulan-tugas'); await card('Dismiss'); await until('dismissed', `!document.querySelector('.idea') && /Dismissed: Perbaiki tes/.test(${log})`);
  await agent('suggest', task); await until('suggested again', `!!document.querySelector('.idea')`); await card('Start session'); await until('runs in its own session', `/is running in its own session/.test(${log}) && ${title} === 'sesi kedua'`); await click('.offer button'); await until('its session is open', `${title} === 'Perbaiki tes' && ${idle} && /Echo: Perbaiki tes login/.test(${log})`);
  await open('sesi kedua'); await agent('suggest', { ...task, title: 'Di salinan' }); await until('card', `!!document.querySelector('.idea')`); await card('Start in a worktree'); await until('created', `/Di salinan” is running/.test(${log})`, 15000); await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('in a worktree', `${title} === 'Di salinan' && ${id('where-name')}.textContent === 'Worktree' && ${idle}`);
  await open('sesi kedua'); await agent('suggest', { ...task, title: 'Di sini' }); await until('card', `!!document.querySelector('.idea')`); await card('Do it here'); await until('done right here', `${idle} && /Echo: Perbaiki tes login/.test(${log}) && ${title} === 'sesi kedua'`); disconnect();
});
