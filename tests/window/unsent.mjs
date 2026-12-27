// What is typed but not sent stays with its session: when another one is opened, and when the app starts again.
import { start } from './lib.mjs';

const h = await start('test unsent'), { until, js, id, type, key, idle } = h, input = `${id('input')}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ready = `!${input}.disabled && !!document.querySelector('#options .model')`;
const row = (title) => `[...(${h.mine}).querySelectorAll('li')].find((x) => x.innerText.includes('${title}'))`, open = (title) => js(`(${row(title)}).querySelector('button').click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'drafts'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', ready, 20000);
  await type('first one'); await key('Enter'); await until('sent', `${idle} && ${h.text}.includes('first one')`, 20000); await until('empty after sending', `${input}.value === ''`);
  await type('left in one'); await h.click('#new'); await until('a new session starts empty', `${input}.value === '' && !${h.text}.includes('first one') && ${ready}`, 20000);
  await type('second one'); await key('Enter'); await until('sent too', `${idle} && ${h.text}.includes('second one')`, 20000); await type('left in two'); await sleep(500);
  await open('first one'); await until('the first has its own text', `${input}.value === 'left in one'`, 15000);
  await open('second one'); await until('and the second', `${input}.value === 'left in two'`, 15000);
  await h.click('#new'); await until('new again', `${input}.value === '' && ${ready}`, 20000); await type('for a new session'); await sleep(500);
  await js('location.reload()'); await sleep(1000); await until('still there after a new start', `${ready} && ${input}.value === 'for a new session'`, 25000);
  await until('listed', `!!(${row('first one')})`, 15000); await open('first one'); await until('also in an older session', `${input}.value === 'left in one'`, 20000); await h.shot('unsent');
  await js(`${input}.value = ''; ${input}.dispatchEvent(new Event('input'))`); await sleep(500); await open('second one'); await until('the second again', `${input}.value === 'left in two'`, 15000); await open('first one'); await until('deleted text stays deleted', `${input}.value === ''`, 15000);
  await js(`localStorage.removeItem('drafts')`);
});
