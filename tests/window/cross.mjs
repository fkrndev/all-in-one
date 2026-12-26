// Sessions that know about each other: listing, reading, sending messages, and suggested tasks.
import { readFileSync, rmSync } from 'node:fs';
import { connect, disconnect, start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test between'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, log = `document.querySelector('#scroll .log').innerText`, title = `${id('title')}.textContent`;
const submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), open = (name) => js(`[...(${h.mine}).querySelectorAll('.open')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`), card = (label) => js(`[...document.querySelectorAll('.idea button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'crossing', 'devin-wakes'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  await type('session first'); await key('Enter'); await until('first session ran', `${idle} && /Echo: session first/.test(${log})`);
  await click('#new'); await until('new session', `${ready} && ${title} === 'New session'`); await type('session second'); await key('Enter'); await until('second session ran', `${idle} && /Echo: session second/.test(${log})`);
  const saved = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((s) => s.title === 'session second').servers.find((x) => x.name === 'sessions'); ok('Devin gets the tools', saved);
  const agent = connect({ ...saved, env: Object.fromEntries(saved.env.map((e) => [e.name, e.value])) });
  let r = await agent('list', { search: 'first' }); const other = r.text.match(/id (\S+): “session first”/)?.[1]; ok('sees the other session', other && /Devin, in test between, idle/.test(r.text), r.text);
  r = await agent('read', { session: other }); ok('reads it without being asked, because it is the same project', /User: session first[^]*Echo:/.test(r.text) && !await js(dialog), r.text);
  let asked = agent('send', { session: other, message: 'Schema changed' }); await until('the user is asked first', `/Let Devin send messages to “session first”/.test(${dialog})`); await submit(); r = await asked; ok('sent', /^Sent/.test(r.text), r.text);
  await open('session first'); await until('appears as a message from another session', `${idle} && document.querySelector('.user .from')?.textContent === 'From “session second”' && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'Schema changed'`); await h.shot('sessions');
  await click('.user .from'); await until('its link opens where it came from', `${title} === 'session second'`);
  r = await agent('send', { session: other, message: 'SLOW second' }); ok('not asked again the next time', /^Sent/.test(r.text)); r = await agent('send', { session: other, message: 'third' }); ok('queued while the other one works', /^Queued/.test(r.text), r.text);
  await open('session first'); await until('the queue looks tidy', `/third/.test(${id('queue')}.innerText) && !!${id('queue')}.querySelector('[aria-label=Queued]')`); await until('the queue is worked through', `${idle} && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'third'`, 20000);

  await open('session second'); const task = { title: 'Fix test', why: 'Tests failed di Windows.', message: 'Fix test login' };
  r = await agent('suggest', task); await until('suggestion card', `/Suggested task\\s*Fix test\\s*Tests failed/.test(document.querySelector('.idea')?.innerText)`); await h.shot('proposal-task'); await card('Dismiss'); await until('dismissed', `!document.querySelector('.idea') && /Dismissed: Fix test/.test(${log})`);
  await agent('suggest', task); await until('suggested again', `!!document.querySelector('.idea')`); await card('Start session'); await until('runs in its own session', `/is running in its own session/.test(${log}) && ${title} === 'session second'`); await click('.offer button'); await until('its session is open', `${title} === 'Fix test' && ${idle} && /Echo: Fix test login/.test(${log})`);
  await open('session second'); await agent('suggest', { ...task, title: 'Di copy' }); await until('card', `!!document.querySelector('.idea')`); await card('Start in a worktree'); await until('created', `/Di copy” is running/.test(${log})`, 15000); await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('in a worktree', `${title} === 'Di copy' && ${id('where-name')}.textContent === 'Worktree' && ${idle}`);
  await open('session second'); await agent('suggest', { ...task, title: 'Di here' }); await until('card', `!!document.querySelector('.idea')`); await card('Do it here'); await until('done right here', `${idle} && /Echo: Fix test login/.test(${log}) && ${title} === 'session second'`); disconnect();
});
