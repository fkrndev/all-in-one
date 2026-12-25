// A session's "⋯" menu, opened and used with the mouse: it stays when the pointer leaves the row, and when the list is drawn anew.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test menu'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, title = `${id('title')}.textContent`;
const make = async (text) => { await js(`document.getElementById('new').click()`); await until('new session', `${ready} && ${title} === 'New session'`); await type(text); await key('Enter'); await until(`made: ${text}`, `${idle} && ${title} === '${text}'`, 15000); };
const row = (text) => `[...(${h.mine}).querySelectorAll('li')].find((x) => x.querySelector('.open').textContent === '${text}')`, item = (text) => `[...document.querySelectorAll('.menu button')].find((x) => x.textContent.trim().startsWith('${text}'))`;
const middle = (node) => js(`(() => { const r = (${node}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const mouse = (type, [x, y], buttons = 0) => h.cdp('Input.dispatchMouseEvent', { type, x, y, button: buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
let at = [600, 300];
const go = async (to) => { for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', [at[0] + ((to[0] - at[0]) * i) / 10, at[1] + ((to[1] - at[1]) * i) / 10]); await sleep(20); } at = to; await sleep(120); };
const press = async () => { await mouse('mousePressed', at, 1); await mouse('mouseReleased', at); await sleep(200); };
// What is really there for a click, not only in the page.
const under = (node) => js(`(${node})?.contains(document.elementFromPoint(${at[0]}, ${at[1]})) ?? false`);
const open = async (text) => { await go(await middle(`${row(text)}.querySelector('.open')`)); await go(await middle(`${row(text)}.querySelector('.act')`)); await press(); await until(`menu of ${text}`, `!!${item('Rename')}`); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'session-order'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('active', 'off'); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  for (const text of ['one', 'two', 'three']) await make(text);
  await open('one'); const place = await middle(item('Rename')); await go(place); await h.shot('menu'); ok('stays when the pointer leaves the row', await under(item('Rename')));
  await press(); await until('and can be clicked', `document.querySelector('.dialog input')?.value === 'one'`); await key('Escape'); await until('closed', `!document.querySelector('.dialog')`);

  await open('one'); const before = await middle(item('Rename')), old = await js(`(window.oldRow = ${row('one')}, true)`);
  await js(`document.querySelector('#agent-filter button:nth-child(2)').click()`); ok('the list was drawn anew', old && await js(`!window.oldRow.isConnected`)); const after = await middle(item('Rename'));
  ok('the menu stays where it was', Math.abs(before[0] - after[0]) < 1 && Math.abs(before[1] - after[1]) < 1, `${before} ${after}`); await go(after); ok('and can still be used', await under(item('Rename')));
  await key('Escape'); await until('nothing is left behind', `!document.querySelector('.menu, .point')`);

  await open('two'); await go([700, 400]); await press(); ok('a click elsewhere closes it', await js(`!document.querySelector('.menu, .point')`));
  // Only one row is lit, and it is clear whose account this session uses.
  const lit = `[...document.querySelectorAll('.menu button')].filter((b) => b.matches(':hover, :focus')).map((b) => b.querySelector('.label').firstChild.textContent).join()`;
  await go(await middle(id('account'))); await press(); await until('the account menu', `!!${item('Settings')}`); await go(await middle(item('Claude'))); ok('one row is lit', await js(lit) === 'Claude', await js(lit));
  ok('the agent in use is marked', await js(`/In use/.test(${item('Devin')}.innerText) && !/In use/.test(${item('Claude')}.innerText)`)); await h.shot('account'); await key('ArrowUp'); ok('the arrow keys go on from there', await js(`document.activeElement.innerText.startsWith('Devin') && getComputedStyle(${item('Claude')}).backgroundColor === 'rgba(0, 0, 0, 0)'`)); await key('Escape');
  await js(`['active', 'agent', 'only'].forEach((k) => localStorage.removeItem(k))`);
});
