// A second Claude account: added, used in the middle of a conversation, and removed again.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

rmSync(process.env.FAKE_CLAUDE_STATE, { force: true });
const h = await start('test accounts'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const input = id('input'), log = `(document.querySelector('#scroll .log')?.textContent ?? '')`, ready = `!${input}.disabled && !!document.querySelector('#options .model')`, name = `${id('account-name')}.textContent`;
// The app's data folder is that of the installed app, so accounts of the user can be in there too.
const room = join(process.env.LOCALAPPDATA, 'local.duet.app', 'claude-accounts'), list = () => (existsSync(room) ? readdirSync(room) : []), before = list();
const send = async (text) => { await js(`${input}.focus()`); await type(text); await key('Enter'); await until(`answered ${text}`, `${idle} && ${log}.includes(${JSON.stringify(`echo: ${text}`)})`, 15000); };
const menu = async () => { await js(`${id('account')}.click()`); await until('the account menu', `[...document.querySelectorAll('.menu button')].some((b) => /^Claude/.test(b.textContent.trim()))`); await js(`[...document.querySelectorAll('.menu button')].find((b) => /^Claude/.test(b.textContent.trim())).click()`); await until('the accounts', `[...document.querySelectorAll('.menu button')].some((b) => /Add another account/.test(b.textContent))`); };
let made = [];
await h.run(async () => {
  try {
    await js(`['panel', 'saved', 'only', 'open-turns', 'claude-account'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('ready', ready, 20000); await until('the usual account', `${name} === 'test@example.com'`);
    await send('STATE one'); ok('works with the usual account', await js(`/"account":"usual"/.test(${log})`));
    await menu(); await h.item('Add another account'); await until('signed in through the terminal', `${name} === 'second@example.com'`, 30000); made = list().filter((x) => !before.includes(x)); ok('one folder was made', made.length === 1);
    await until('the conversation goes on with it', `/Goes on with second@example.com/.test(${log})`, 15000); await send('STATE two'); ok('really with the other account, and it remembers', await js(`/"account":"second"/.test(${log})`)); await menu(); await h.shot('accounts');
    await h.item('test@example.com'); await until('back', `${name} === 'test@example.com'`); await send('STATE three'); ok('with the usual one again', await js(`${log}.match(/"account":"usual"/g).length === 2`));
    await menu(); await h.item('second@example.com'); await until('and over', `${name} === 'second@example.com'`); await js('location.reload()'); await sleep(1000); await until('started again', ready, 20000); await until('new sessions use it', `${name} === 'second@example.com'`);
    await js(`[...document.querySelectorAll('#sessions li')].find((x) => /STATE one/.test(x.innerText)).querySelector('.open').click()`); await until('opened', `${idle} && /STATE three/.test(${log})`); await send('STATE four'); ok('the session kept its account', await js(`/STATE four[^]*"account":"second"/.test(${log})`));
    await menu(); await h.item('Remove this account'); await until('asks first', `/Remove this Claude account/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`); await until('gone', `${name} === 'test@example.com'`, 15000); ok('its folder too', list().every((x) => before.includes(x)));
    await send('STATE five'); ok('the conversation goes on with the usual account', await js(`/STATE five[^]*"account":"usual"/.test(${log})`));
  } finally { await js(`['agent', 'claude-account'].forEach((k) => localStorage.removeItem(k))`); const left = list().filter((x) => !before.includes(x)); if (left.length) console.log('LEFT BEHIND:', left.join()); }
});
