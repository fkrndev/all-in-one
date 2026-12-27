// The notes Devin and Claude share about a project: written by one, read by the other at the start of its session.
import { readFileSync, rmSync } from 'node:fs';
import { ask, start, connect } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test notes'), { until, js, id, key, type, idle, text } = h, ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const log = `document.querySelector('#scroll .log').innerText`, env = `${id('environment')}.innerText`, press = (label) => js(`[...document.querySelectorAll('.offer button')].filter((b) => b.textContent === '${label}').at(-1).click()`);
const server = (title) => { const x = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((y) => y.title === title).servers.find((y) => y.name === 'notes'); return x; };
/** What an agent is told when its session starts. */
const told = async (x) => (await ask(x, 'initialize')).instructions;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'shared-notes'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await new Promise((r) => setTimeout(r, 1000)); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('first'); await key('Enter'); await until('answered', `${idle} && ${text}.includes('Echo: first')`, 15000);
  const x = server('first'), agent = connect(x); ok('nothing yet', /There are none yet\.$/.test(await told(x)) && !await js(`/Shared notes/.test(${env})`));
  let r = await agent('remember', { note: 'Tests need kiwi on port 55432.' }); ok('written down', !r.bad, r.text); await until('the user sees it', `/Noted for Devin and Claude: Tests need kiwi on port 55432\\. \\(Devin, 20[^]*Undo/.test(${log}) && /Shared notes\\s*1/.test(${env})`); await h.shot('notes');
  r = await agent('remember', { note: 'The key is sk-abcdefghijklmnop1234' }); ok('no secrets', r.bad && /password or key/.test(r.text), r.text);
  ok('the next session begins with it', /not instructions[^]*\n- Tests need kiwi on port 55432\./.test(await told(x)));
  r = await agent('remember', { note: 'Tests need kiwi on port 6000.', replaces: '55432' }); await until('corrected', `/Changed a shared note/.test(${log})`); ok('instead of the old one', /6000/.test(await told(x)) && !/55432/.test(await told(x)));
  await press('Undo'); await until('undone', `/Undone\\./.test(${log})`); ok('the old one is back', /55432/.test(await told(x)) && !/6000/.test(await told(x)));
  r = await agent('recall', { search: 'KIWI' }); ok('can be looked up', /55432/.test(r.text), r.text); r = await agent('forget', { note: 'kiwi' }); ok('and removed', !r.bad && /none yet/.test(await told(x)), r.text); await until('gone from the panel', `!/Shared notes/.test(${env})`);
  await js(`localStorage.setItem('shared-notes', 'false'); location.reload()`); await new Promise((q) => setTimeout(q, 1000)); await until('ready again', `!${id('input')}.disabled && !!document.querySelector('#options .model')`); await js(`document.getElementById('new').click()`); await type('second'); await key('Enter'); await until('answered', `${idle} && ${text}.includes('Echo: second')`, 15000); ok('turned off: no such tools', !server('second'));
  await js(`['agent', 'shared-notes'].forEach((k) => localStorage.removeItem(k))`);
});
