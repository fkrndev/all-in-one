// Takes pictures of all main screens in dark and light mode: node tests/window/run.mjs tour (with KEEP=1).
import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
for (const f of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(f, { force: true });
const h = await start('shop'), { until, js, id, key, type, idle, click, shot } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, send = async (t) => { await type(t); await key('Enter'); };
const both = async (name) => { for (const t of ['dark', 'light']) { await js(`document.documentElement.style.colorScheme = '${t}'`); await sleep(350); await shot(`${name}-${t}`); } };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'schedules'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1200); await until('ready', ready); await sleep(600); await both('empty');
  await send('WORK'); await until('permission', `!!document.querySelector('.ask .primary')`); await sleep(300); await both('izin'); await js(h.allow); await until('finished', `${idle} && !!document.querySelector('.turn-card')`); await send('SARAN **hello**, try explain `app.js`'); await until('suggestions', `${idle} && !!document.querySelector('.suggest')`); await sleep(300); await both('chat');
  await js(`document.querySelector('#options .model').click()`); await sleep(300); await both('menu'); await key('Escape');
  await click('#connectors'); await until('connectors', `!!document.querySelector('.page-head .primary')`); await both('konektor'); await js(`document.querySelector('.page-head .primary').click()`); await sleep(200); await h.item('Database'); await sleep(350); await both('dialog'); await js(`document.querySelector('.dialog [type=button]').click()`);
  await h.settings('General'); await sleep(300); await both('settings'); await h.settings('Providers', 'Claude'); await sleep(900); await both('providers'); await h.settings('Appearance'); await sleep(200); await both('appearance'); await click('#board'); await sleep(300); await both('board'); await click('#scheduled'); await sleep(300); await both('scheduled'); await js(`document.querySelector('#sessions .open').click()`); await sleep(400);
  await click('#toggle-side'); await sleep(300); await both('changes'); await js(`document.querySelector('.turn-row').click()`); await sleep(500); await both('file'); await click('#toggle-side');
  await js(`document.querySelector('#scroll').replaceChildren(Object.assign(document.createElement('div'), { className: 'welcome', innerHTML: '<span class="spark"><i></i><i></i><i></i></span><span>Starting a session…</span>' }))`); await sleep(700); await both('wait'); await click('#new'); await js(`localStorage.removeItem('panel')`);
});
