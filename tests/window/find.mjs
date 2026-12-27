// Ctrl+F in a conversation, also in turns that are not drawn, and the time of every message, also after loading it again.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_CLAUDE_STATE, process.env.FAKE_DEVIN_STATE]) rmSync(file, { force: true });
const h = await start('test find'), { until, js, id, type, key, idle, click } = h, input = `${id('input')}`, bar = `${id('find-bar')}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ready = `!${input}.disabled && !!document.querySelector('#options .model')`;
const search = async (text) => { await js(`(() => { const f = ${bar}.querySelector('input'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input')); })()`); }, count = `${bar}.querySelector('small').textContent`, clock = '/^\\d\\d:\\d\\d$/';
const send = async (text) => { await js(`${input}.focus()`); await type(text); await key('Enter'); await until(`answered ${text}`, `${idle} && [...document.querySelectorAll('#scroll .message')].at(-1)?.innerText.includes(${JSON.stringify(text)}) && !!document.querySelector('#scroll .log > .foot:last-child, #scroll .log > .foot')`, 20000); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'open-turns', 'drafts'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('ready', ready, 20000);
  await until('nothing to find yet', `${id('find')}.hidden`);
  await send('zebra stripes'); for (let i = 1; i <= 4; i++) await send(`filler ${i}`); await send('another zebra');
  await until('times below both', `${clock}.test(document.querySelector('.message .actions time').textContent) && ${clock}.test([...document.querySelectorAll('.foot small')].at(-1).textContent) && getComputedStyle(document.querySelector('.message .actions time')).opacity === '1'`); await h.shot('find-times');
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true }))`); await until('the bar opens', `!${bar}.hidden && ${bar}.contains(document.activeElement)`);
  await search('zebra'); await until('counts, latest first', `/^(\\d+) of \\1$/.test(${count}) && Number(${count}.split(' of ')[1]) >= 2`, 10000); await until('colored', `CSS.highlights.get('found')?.size > 0`); await h.shot('find-bar');
  await js(`(() => { const w = ${bar}.querySelector('select'); w.value = 'user'; w.dispatchEvent(new Event('change')); })()`); await until('only mine', `${count} === '2 of 2'`);
  await js(`${bar}.querySelector('input').focus()`); await key('Enter'); await until('to the older one', `${count} === '1 of 2' && ${bar}.contains(document.activeElement)`); await until('it is in view', `(() => { const m = [...document.querySelectorAll('#scroll .message')].find((x) => x.innerText.includes('zebra stripes')), r = m?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; })()`);
  await search('nowhere at all'); await until('says when there is nothing', `${count} === 'Nothing found'`);
  await key('Escape'); await until('Esc closes it', `${bar}.hidden && document.activeElement === ${input}`);
  // Times of a conversation that is loaded again come from what is stored.
  await js('location.reload()'); await sleep(1000); await until('again', ready, 20000); const row = `[...(${h.mine}).querySelectorAll('li')].find((x) => x.innerText.includes('zebra stripes'))`; await until('listed', `!!(${row})`, 15000); await js(`(${row}).querySelector('button').click()`);
  await until('times are still there', `document.querySelectorAll('#scroll .message').length >= 2 && [...document.querySelectorAll('#scroll .message .actions time')].every((t) => ${clock}.test(t.textContent)) && [...document.querySelectorAll('#scroll .foot small')].every((t) => ${clock}.test(t.textContent))`, 20000);
  await click('#find'); await search('zebra stripes'); await until('found after loading, too', `/of [1-9]/.test(${count})`, 10000);
  await click('#new'); await until('another session closes it', `${bar}.hidden`, 10000);
  await js(`localStorage.removeItem('agent')`);
});
