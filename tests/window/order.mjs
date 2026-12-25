// Sessions in the sidebar dragged into another order, and dialogs that close with a click outside.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test order'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, order = `[...((${h.mine})?.querySelectorAll('li .open') ?? [])].map((x) => x.textContent).join()`, title = `${id('title')}.textContent`, dialog = `!!document.querySelector('.dialog')`;
const make = async (text) => { await js(`document.getElementById('new').click()`); await until('new session', `${ready} && ${title} === 'New session'`); await type(text); await key('Enter'); await until(`made: ${text}`, `${idle} && ${title} === '${text}' && ${h.text}.includes('Echo: ${text}')`, 15000); };
const middle = (text) => js(`(() => { const r = [...(${h.mine}).querySelectorAll('li')].find((x) => x.querySelector('.open').textContent === '${text}').getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2]; })()`);
const mouse = (type, [x, y], buttons) => h.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
const click = async (at) => { await mouse('mousePressed', at, 1); await mouse('mouseReleased', at, 0); await sleep(150); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'session-order'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  for (const text of ['one', 'two', 'three']) await make(text); await until('newest first', `${order} === 'three,two,one'`);
  const from = await middle('one'), to = await middle('three'); await mouse('mousePressed', from, 1); for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', [from[0], from[1] + ((to[1] - 8 - from[1]) * i) / 8], 1); await sleep(40); } await until('dragged to the top', `${order} === 'one,three,two' && !!document.querySelector('#sessions li.held')`); await h.shot('drag');
  const card = `document.querySelector('.carried')`; ok('a card follows the pointer, over an empty place', await js(`${card}.textContent === 'one' && getComputedStyle(document.querySelector('#sessions li.held .open')).opacity === '0'`)); const top = await js(`${card}.getBoundingClientRect().top`); await mouse('mouseMoved', [to[0] + 30, to[1] - 2], 1); await sleep(60); ok('at the same distance', Math.abs(await js(`${card}.getBoundingClientRect().top`) - top - 6) < 1.5);
  await mouse('mouseReleased', [to[0], to[1] - 8], 0); await sleep(200);
  ok('letting go does not open it', await js(`${title} === 'three' && !document.querySelector('#sessions li.held, .carried, body.carrying')`));
  await mouse('mousePressed', to, 1); for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', [to[0], to[1] + ((from[1] + 8 - to[1]) * i) / 8], 1); await sleep(30); } await until('dragged down', `${order} === 'three,two,one'`); await key('Escape'); await until('Escape puts it back', `${order} === 'one,three,two' && !${card}`); await mouse('mouseReleased', from, 0); await sleep(150);
  await click(await middle('one')); await until('a click still does', `${title} === 'one'`);
  await make('four'); await until('later ones come on top, the others stay', `${order} === 'four,one,three,two'`);
  await js(`location.reload()`); await sleep(1000); await until('remembered', `${ready} && ${order} === 'four,one,three,two'`, 15000);
  await js(`[...(${h.mine}).querySelectorAll('.open')].find((x) => x.textContent === 'four').focus()`); await h.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, modifiers: 1 }); await until('with the keyboard', `${order} === 'one,four,three,two' && document.activeElement.textContent === 'four'`);
  await js(`document.querySelector('#agent-filter .how').click()`); await until('the way back', `/Sessions newest first again/.test(document.querySelector('.menu')?.innerText)`); await h.item('Sessions newest first again'); await until('newest first again', `${order} === 'four,three,two,one'`);

  await key('k', 'KeyK', 2); await until('search is open', dialog); const box = await js(`(() => { const r = document.querySelector('.dialog').getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; })()`);
  await click([box[0] + 4, box[1] + 4]); ok('a click on its edge keeps it open', await js(dialog)); await mouse('mousePressed', [box[0] + 60, box[1] + 22], 1); await mouse('mouseMoved', [box[0] - 60, box[1] + 22], 1); await mouse('mouseReleased', [box[0] - 60, box[1] + 22], 0); await sleep(150); ok('so does selecting text and letting go outside', await js(dialog));
  await click([box[2] + 60, box[3] + 60]); ok('a click outside closes it', !await js(dialog));
  await js(`(${h.mine}).querySelector('li .act').click()`); await h.item('Delete'); await until('asks first', dialog); await click([20, 700]); ok('outside counts as Cancel', !await js(dialog) && await js(`${order} === 'four,three,two,one'`));
  await js(`localStorage.removeItem('agent')`);
});
