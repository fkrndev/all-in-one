// The box under a subagent: the main agent passes the message on, and the answer shows up in the same place.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test subagent'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const send = async (t) => { await js(`${id('input')}.focus()`); await type(t); await key('Enter'); }, log = `document.querySelector('#scroll .log').innerText`, page = `document.querySelector('.task-page')`, inside = `(${page}?.querySelector('.task-view').innerText ?? '')`, box = `${page}.querySelector('.message-agent')`, outbox = `(${page}?.querySelector('.outbox').innerText ?? '')`;
const put = async (t) => { await js(`${box}.querySelector('textarea').focus()`); await h.cdp('Input.insertText', { text: t }); };
const write = async (t) => { await put(t); await key('Enter'); }, open = (n) => js(`[...document.querySelectorAll('#environment button.label')].filter((b) => b.textContent === 'Count files')[${n}].click()`);
const begin = async (agent) => { await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"${agent}"'); location.reload()`); await sleep(1000); await until(`${agent} ready`, `!${id('input')}.disabled && !!document.querySelector('#options .model')`, 15000); };
await h.run(async () => {
  await begin('claude'); await send('SUBAGENT'); await until('Claude\'s subagent is done', `${idle} && /1 finished/.test(${id('environment')}.innerText)`, 15000); await js(`document.querySelector('#environment .row .label[aria-expanded]').click()`); await open(0);
  await until('a box under it', `${page} && !${box}.hidden && /2 files/.test(${inside})`); await write('And folders?'); await until('passed on by the main agent', `/Passing your message on to “Count files”/.test(${log})`); await until('it goes on, with the message in its conversation', `/Running/.test(document.querySelector('.task-state').innerText) && /And folders\\?/.test(${inside})`); ok('nothing is left waiting', await js(`${outbox} === ''`));
  await put('typing on'); await until('its answer', `/Helper heard: And folders\\?/.test(${inside}) && /Finished/.test(document.querySelector('.task-state').innerText)`, 10000); ok('typing is not disturbed', await js(`${box}.querySelector('textarea').value === 'typing on' && document.activeElement === ${box}.querySelector('textarea')`)); ok('the answer shows once', await js(`${inside}.match(/Helper heard/g).length === 1`)); ok('it is still the same subagent', await js(`document.querySelectorAll('.task-view .user').length === 1`)); await h.shot('subagent-message');
  await key('Enter'); await until('answered again', `/Helper heard: typing on/.test(${inside})`, 10000); await until('idle', idle); await write('IGNORE this'); await until('says when it was not passed on', `/did not pass it on[^]*Try again/.test(${outbox})`, 10000); await h.shot('subagent-failed'); await js(`${page}.querySelector('.outbox [aria-label=Remove]').click()`); await until('removed', `${outbox} === ''`);
  await js(`document.querySelector('.task-title button').click()`); ok('one subagent in the list, and no box', await js(`document.querySelectorAll('.task-view .task').length === 1 && ${box}.hidden`));

  await begin('devin'); await send('SUBAGENT ENDLESS'); await until('Devin\'s subagent works', `${idle} && document.querySelectorAll('#environment .stop').length === 1`, 15000); await open(0); await until('the box', `${page} && !${box}.hidden`);
  await write('What else?'); await until('waits, and says why', `/What else\\?\\s*Sent as soon as it is done/.test(${outbox})`); await h.shot('subagent-waiting'); await js(`document.querySelector('.task-state .stop').click()`);
  await until('sent once it is done', `/Helper heard: What else\\?/.test(${inside}) && ${outbox} === ''`, 15000); ok('what it said before stays', await js(`/Canceled[^]*What else\\?[^]*Helper heard/.test(${inside})`), await js(inside)); await h.shot('subagent-devin');
  await js(`localStorage.removeItem('agent')`);
});
