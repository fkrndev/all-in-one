// One session worked on in turns by Devin and Claude.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_CODEX_STATE]) rmSync(file, { force: true });
const h = await start('test p'), { until, js, id, key, type, shot, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, log = `document.querySelector('#scroll .log').innerText`, app = `${h.repo}\\src\\app.js`, code = () => readFileSync(app, 'utf8');
const last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, lines = `[...document.querySelectorAll('.switched span')].map((x) => x.textContent).join()`;
const users = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.innerText.trim()).join('|')`, mode = `document.querySelector('#mode button').textContent`;
const press = (box, label) => js(`[...document.querySelectorAll('${box} button')].findLast((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
const to = async (agent, count) => { await click('#agent'); await h.item(agent); await until(`switch to ${agent}`, `${idle} && ${id('agent-name')}.textContent === '${agent}' && document.querySelectorAll('.switched').length === ${count} && document.querySelector('#mode button')?.disabled === false`); };
const git = (args) => execSync(`git ${args}`, { cwd: h.repo, encoding: 'utf8' });

await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('starts with Devin', `!${id('input')}.disabled && ${id('agent-name')}.textContent === 'Devin' && !!document.querySelector('#options .model')`);
  await send('WORK'); await until('permission', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('Devin finished', `${idle} && (${last}).includes('Echo: WORK')`);
  await js(`document.querySelector('#mode button').click()`); await h.item('Bypass'); await until('Devin uses Bypass', `/Bypass/.test(${mode})`);
  const status = git('status --porcelain');

  await to('Claude', 1); ok('Devin\'s conversation stays on the screen', await js(`${users} === 'WORK' && ${log}.includes('Echo: WORK')`)); ok('permissions do not come along', await js(`${mode} === 'Ask'`)); ok('the user\'s git did not change', git('status --porcelain') === status);
  await send('SHOWNOTE hello'); await until('Claude answers in the same session', `${idle} && (${last}).includes('Claude echo: SHOWNOTE hello')`);
  const note = await js(last); 
  ok('the note holds messages, answers, tasks and files', /switched this session from Devin to you, Claude/.test(note) && /User: WORK/.test(note) && /Devin: Echo: WORK/.test(note.replace(/\*/g, '')) && /\[completed\] Run ping/.test(note) && /src\\app\.js/.test(note) && /Use your own tools, skills/.test(note));
  ok('the note does not show as a user message', await js(`${users} === 'WORK|SHOWNOTE hello'`)); await shot('moved');
  const full = note.match(/is in (.*?\.md)\./)[1]; ok('the full conversation is saved as a file', /## User\n\nWORK/.test(readFileSync(full, 'utf8')) && /ping -n 5/.test(readFileSync(full, 'utf8')));
  await send('SHOWNOTE second'); await until('the note is only sent once', `${idle} && (${last}).includes('Note: none')`);

  writeFileSync(app, 'let a = 99;\n'); await press('.switched', 'Restore files'); await until('the files that will go back', `/Restore\\s*src\\/app\\.js/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`);
  await until('files brought back', `/1 file was restored/.test(${log})`); ok('the content is as it was at the switch', /a = 10/.test(code()));
  await press('.offer', 'Undo'); await until('asks for confirmation again', `!!document.querySelector('.dialog .danger-fill')`); await js(`document.querySelector('.dialog .danger-fill').click()`); await until('bringing back can be undone', `document.querySelectorAll('.offer').length === 2`); ok('the newest content is back', /a = 99/.test(code()));

  await to('Devin', 2); ok('the old Bypass does not turn itself on', await js(`!/Bypass/.test(${mode})`));
  await send('SHOWNOTE reverse'); await until('Devin answers again', `${idle} && (${last}).includes('Echo: SHOWNOTE reverse')`);
  const back = await js(last); ok('Devin is only told what happened while it was away', /You already know the earlier part/.test(back) && /Conversation\s+User: SHOWNOTE hello/.test(back));
  const undoable = `[...document.querySelectorAll('.step-actions')].filter((x) => !x.hidden).length`; ok('before the switch nothing can be reverted', await js(`${undoable} === 0`));
  await send('again'); await until('afterwards it can', `${idle} && ${undoable} === 1`);
  const badge = `(${h.mine}).querySelector('.who')`; ok('one row in the sidebar', await js(`(${h.mine}).querySelectorAll('li').length === 1 && ${badge}.title.startsWith('Shared by Devin and Claude. ')`)); ok('the agent that has the session stands out', await js(`(() => { const now = ${badge}.querySelectorAll('.logo.now'); return now.length === 1 && ${badge}.title.toLowerCase().includes(now[0].classList[1] + ' is ') && now[0].classList.contains(${id('agent-name')}.textContent.toLowerCase()); })()`)); await h.shot('who-now');
  await js(`document.querySelector('#agent-filter [aria-label="Devin"]').click()`); await until('shows under the agent that has it now', `(${h.mine})?.querySelectorAll('li').length === 1`); await js(`document.querySelector('#agent-filter [aria-label="Claude"]').click()`); await until('and not under the one before', `!(${h.mine})?.querySelectorAll('li').length`); await js(`document.querySelector('#agent-filter [aria-label="All"]').click()`);

  const before = await js(users);
  await js(`location.reload()`); await sleep(1000); await until('the app is opened again', `!${id('input')}.disabled && (${h.mine})?.querySelectorAll('li').length === 1`); await js(`(${h.mine}).querySelector('.open').click()`);
  await until('the conversation is whole and in order', `${users} === ${JSON.stringify(before)} && ${lines} === 'Devin → Claude,Claude → Devin' && ${log}.indexOf('Echo: WORK') < ${log}.indexOf('Claude echo: SHOWNOTE hello') && ${log}.indexOf('SHOWNOTE second') < ${log}.indexOf('Echo: SHOWNOTE reverse') && document.querySelector('#mode button')?.disabled === false`);
  await until('revert is still limited', `${undoable} === 1`); await shot('moved-loaded');
  await send('after load'); await until('Devin continues', `${idle} && (${last}).includes('Echo: after load')`);

  await send('QUOTA please finish'); await until('an offer to switch when the quota is empty', `${idle} && /Devin is out of quota\\.[^]*Continue with Claude/.test([...document.querySelectorAll('.offer')].at(-1)?.innerText)`); ok('does not switch by itself', await js(`${id('agent-name')}.textContent === 'Devin'`)); await shot('quota-gone');
  await press('.offer', 'Continue with Claude'); await until('Claude takes over the waiting message', `${idle} && ${id('agent-name')}.textContent === 'Claude' && (${last}).includes('Claude echo: Continue where Devin stopped.')`);
  const rest = await js(last); ok('Claude knows what is unfinished', /User: QUOTA please finish/.test(rest) && /stopped before finishing/.test(rest) && /Conversation\s+User: SHOWNOTE reverse/.test(rest));

  await to('Devin', 4); await to('Codex', 5); await to('Claude', 6); await to('Codex', 7); await send('SHOWNOTE codex'); await until('an agent passed over without a message is told everything', `${idle} && /Echo|echo/.test(${last}) && ${log}.includes('SHOWNOTE codex')`);
  const codex = Object.values(JSON.parse(readFileSync(process.env.FAKE_CODEX_STATE, 'utf8'))).map((x) => x.told ?? '').find((x) => x.includes('SHOWNOTE codex')) ?? ''; ok('not only what is new', /what happened before you joined/.test(codex) && /user: WORK\n\s*assistant: \[Devin\]/.test(codex) && !/<handoff/.test(codex.split('user: [From the app]')[0]) && codex.trim().endsWith('SHOWNOTE codex') && !/You already know/.test(codex.split('## Conversation')[0]), codex.slice(0, 700));
  await to('Devin', 8); await send('BACKGROUND'); await until('background tasks running', `${idle} && document.querySelectorAll('#environment .stop').length >= 1`); await click('#agent'); await h.item('Claude'); await until('asked to stop the background task', `/Only one agent works on the files/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`);
  await until('stops first, then switches', `${idle} && ${id('agent-name')}.textContent === 'Claude' && !document.querySelector('#environment .stop')`, 15000);

  await js(`${id('title-menu')}.click()`); await h.item('Rename'); await until('rename', `!!document.querySelector('.dialog input')`); await js(`document.querySelector('.dialog input').value = 'Combined'`); await js(`document.querySelector('.dialog [type=submit]').click()`); await until('new name', `${id('title')}.textContent === 'Combined'`);
  ok('safe points are stored outside of branches', git('for-each-ref refs/all-in-one').trim().split('\n').length >= 4 && git('branch -a').trim() === '* main');
  await h.clean(); ok('deleting cleans up both agents and the safe points', git('for-each-ref refs/all-in-one').trim() === '' && Object.keys(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).length === 0);
});
