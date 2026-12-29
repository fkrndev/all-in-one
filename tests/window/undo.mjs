// Undo, fork, and the remaining quota in Claude sessions.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test r'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, app = `${h.repo}\\src\\app.js`, made = `${h.repo}\\src\\new.txt`;
const users = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.innerText.trim()).join('|')`, able = `[...document.querySelectorAll('.step-actions')].filter((x) => !x.hidden).length`, ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
const act = (n, title) => js(`document.querySelectorAll('.message')[${n}].querySelector('[title^="${title}"]').click()`), confirm = () => js(`document.querySelector('.dialog .danger-fill').click()`), empty = () => js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000);
  await until('Claude\'s session', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  await send('one'); await until('message 1', `${idle} && (${last}).includes('Claude echo: one') && ${able} === 1`);
  await send('WORK'); await until('permission', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('message 2', `${idle} && (${last}).includes('Claude echo: WORK') && ${able} === 2`); ok('the file changed', /a = 10/.test(readFileSync(app, 'utf8')) && existsSync(made));
  await send('three MEMORY'); await until('message 3', `${idle} && (${last}).includes('Memory: one,WORK.') && ${able} === 3`);

  await act(1, 'Revert'); await until('the plan is shown first', `/Restore\\s*src\\\\app\\.js[^]*Ran\\s*ping/.test(document.querySelector('.dialog')?.innerText)`); await h.shot('undo'); await confirm();
  await until('the conversation went back', `${users} === 'one' && ${id('input')}.value === 'WORK' && ${able} === 1 && ${ready}`); ok('the files went back too', /a = 1;/.test(readFileSync(app, 'utf8')) && !existsSync(made)); await empty();
  await send('four MEMORY'); await until('Claude forgot what was undone', `${idle} && (${last}).includes('Memory: one.')`);
  await js(`location.reload()`); await sleep(1000); await until('open again', `${ready} && !!(${h.mine})?.querySelector('li')`); await js(`(${h.mine}).querySelector('.open').click()`); await until('its history is still right', `${users} === 'one|four MEMORY' && ${able} === 2 && ${ready}`);
  await send('five MEMORY'); await until('and so is its memory', `${idle} && (${last}).includes('Memory: one,four.')`);

  await act(0, 'Fork'); await until('a branch from the first message', `${users} === 'one' && ${id('title')}.textContent === 'one (fork)' && ${ready}`); { const names = `[...(${h.mine}).querySelectorAll('li')].map((x) => (x.classList.contains('fork') ? '>' : '') + x.querySelector('.open').textContent).join('|')`; await until('it stands under its session', `/(^|\\|)one\\|>one \\(fork\\)/.test(${names})`); await h.shot('fork'); await js(`(${h.mine}).querySelector('.forks').click()`); await until('the open fork stays in sight', `/>one \\(fork\\)/.test(${names})`); await js(`(${h.mine}).querySelector('.forks').click()`); } await send('six MEMORY'); await until('the branch only knows up to there', `${idle} && (${last}).includes('Memory: one.')`); ok('its original session is still there', await js(`(${h.mine}).querySelectorAll('li').length === 2`));
  await act(0, 'Revert'); await until('asks for confirmation', `!!document.querySelector('.dialog .danger-fill')`); await confirm(); await until('even the first message can be undone', `${users} === '' && ${id('input')}.value === 'one' && ${ready}`); await empty(); await send('seven MEMORY'); await until('clean start', `${idle} && (${last}).includes('Memory: empty.') && ${users} === 'seven MEMORY'`);

  const row = `[...document.querySelectorAll('#environment div')].find((x) => /^\\s*Plan usage/.test(x.innerText))?.innerText`; await until('remaining quota in the panel', `/41%/.test(${row})`);
  await send('/usage'); await until('quota details', `/5-hour limit\\s*23% used · resets \\d\\d:\\d\\d[^]*Weekly limit\\s*41% used/.test(document.querySelector('.usage-view')?.innerText)`); await h.shot('quota'); await click('#toggle-environment');
  await send('NEARLY'); await until('a warning before it runs out', `${idle} && /Claude has used 92% of its 5-hour limit[^]*Switch to Devin/.test(${id('limit')}.innerText) && /92%/.test(${row})`);
  await send('NEARLY MORE'); await until('the same warning with the new number', `${idle} && /has used 95%/.test(${id('limit')}.innerText) && !document.querySelector('.log .offer')`); await h.shot('limit');
  await js(`${id('limit')}.querySelector('[aria-label="Hide"]').click()`); await until('hidden', `${id('limit')}.hidden`); await send('NEARLY'); await until('and it stays hidden in this period', `${idle} && ${id('limit')}.hidden && /92%/.test(${row})`); await js('location.reload()'); await until('back', `${ready} && ${id('limit')}`, 20000); await send('NEARLY'); await until('there again', `${idle} && !${id('limit')}.hidden`);
  await js(`${id('limit')}.querySelector('button').click()`); await until('switch from the warning', `${idle} && ${id('agent-name')}.textContent === 'Devin' && ${ready}`);
  await send('/usage'); await until('Devin: a link to its quota page', `/Devin shows your remaining quota/.test(document.querySelector('.usage-view')?.innerText) && !!document.querySelector('.usage-view a[href*="app.devin.ai"]')`);
});
