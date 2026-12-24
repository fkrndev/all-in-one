// Devin and Claude ask each other questions and give each other tasks, through the real MCP server.
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { connect, disconnect, start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes m'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, env = `${id('environment')}.innerText`, log = `document.querySelector('#scroll .log').innerText`, dialog = `document.querySelector('.dialog')?.innerText`;
const db = () => JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'));
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'teamwork'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); localStorage.setItem('team-within', '4000'); location.reload()`); await sleep(1000); await until('Claude\'s session', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  await type('mulai'); await key('Enter'); await until('session running', `${idle} && ${log}.includes('Claude echo: mulai')`);
  const dir = `${process.env.LOCALAPPDATA}\\local.duet.app\\servers`, config = readdirSync(dir).map((f) => `${dir}\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).map((f) => JSON.parse(readFileSync(f, 'utf8')).mcpServers.devin).find((x) => x?.env.AIO_RELAY_FOLDER === h.repo); ok('Claude gets a tool named devin', Boolean(config)); const devin = connect(config);

  let asked = devin('ask', { question: 'halo SERVERS' }); await until('the user is asked once', `/Let Claude work with Devin\\?[^]*own quota/.test(${dialog})`); await js(`document.querySelector('.dialog [type=button]').click()`); let r = await asked; await until('the dialog is closed', `!document.querySelector('.dialog')`); ok('refused: nobody is called', r.bad && /did not allow/.test(r.text));
  asked = devin('ask', { question: 'halo SERVERS' }); await until('asked again', `!!${dialog}`); await js(`document.querySelector('.dialog [type=submit]').click()`); r = await asked;
  ok('Devin\'s answer returns to Claude', !r.bad && /^Reply from Devin \(another agent/.test(r.text) && /helping Claude/.test(r.text) && /do not change any files/.test(r.text)); ok('the helper cannot call another agent', /Servers: code-map/.test(r.text) && !/,claude/.test(r.text));
  ok('uses the reading mode', Object.values(db())[0].o.mode === 'ask'); await until('shows as a subagent, not as a new session', `/Background tasks[^]*1 finished/.test(${env}) && (${h.mine}).querySelectorAll('li').length === 1`);

  asked = devin('assign', { title: 'Ubah nilai a', task: 'WORK sekarang' }); await until('its permission appears in Claude\'s conversation', `/Allow Devin \\(helping Claude\\) to run this command\\?/.test(document.querySelector('.ask')?.innerText)`); await until('still running', `/Devin: Ubah nilai a/.test(${env})`); await h.shot('tim'); 
  const box = await js(`(() => { const r = (${h.mine}).querySelector('li').getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`); await h.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box }); await sleep(200);
  ok('agent badge, status dot and buttons stay visible when hovering', await js(`(() => { const li = (${h.mine}).querySelector('li'); return li.matches(':hover') && ['.who', '.dot', '.act'].every((q) => li.querySelector(q)?.getBoundingClientRect().width > 0) && li.scrollWidth <= li.clientWidth; })()`)); await h.shot('hover');
  await sleep(4500); r = await asked; ok('not finished: the task\'s name is given', /still working[^]*job "h2"/.test(r.text));
  await js(h.allow); r = await devin('wait', { job: 'h2' }); ok('the result and the changed files', /Echo:[^]*WORK sekarang/.test(r.text) && /Files Devin changed:[^]*src\\app\.js[^]*new\.txt/.test(r.text) && /a = 10/.test(readFileSync(`${h.repo}\\src\\app.js`, 'utf8'))); ok('one and the same conversation', Object.values(db()).length === 1 && Object.values(db())[0].log.filter((u) => u.sessionUpdate === 'user_message_chunk').length === 2 && Object.values(db())[0].o.mode === 'accept-edits');
  ok('a task that does not exist', (await devin('wait', { job: 'h9' })).bad);
  await js(`[...document.querySelectorAll('#environment button')].find((b) => /finished/.test(b.textContent)).click()`); await js(`[...document.querySelectorAll('#environment .label')].find((b) => b.textContent === 'Devin: Ubah nilai a').click()`); await until('its steps can be seen', `/Task[^]*Carry out the task|Echo: /.test(document.querySelector('.task-view')?.innerText) && !!document.querySelector('.task-view .tool')`); await click('#toggle-environment');

  asked = devin('ask', { question: 'SLOW' }); await until('working', `document.querySelectorAll('#environment .stop').length === 1`); await sleep(600); await js(`document.querySelector('#environment .stop').click()`); r = await asked; ok('the user can stop it', r.bad && /could not finish/.test(r.text)); await until('nothing is left', `!document.querySelector('#environment .stop')`);
  asked = devin('ask', { question: 'QUOTA' }); r = await asked; ok('an empty quota is passed on', r.bad && /Quota exhausted/.test(r.text)); ok('without a confusing offer', !await js(`/out of quota/.test(${log})`));

  await js(`localStorage.setItem('agent', '"devin"')`); await click('#new'); await until('Devin\'s session', `${ready} && ${id('agent-name')}.textContent === 'Devin' && document.querySelectorAll('#scroll .user').length === 0`); await type('mulai juga'); await key('Enter'); await until('running', `${idle} && ${log}.includes('Echo: mulai juga')`);
  const mine = Object.values(db()).find((s) => s.title === 'mulai juga').servers.find((x) => x.name === 'claude'); const claude = connect({ ...mine, env: Object.fromEntries(mine.env.map((e) => [e.name, e.value])) });
  asked = claude('ask', { question: 'apa kabar STATE' }); await until('the other direction asks too', `/Let Devin work with Claude/.test(${dialog})`); await js(`document.querySelector('.dialog [type=submit]').click()`); r = await asked; ok('Devin gets Claude\'s answer', /^Reply from Claude/.test(r.text) && /helping Devin/.test(r.text) && /"mode":"default"/.test(r.text) && !/"map":"[^"]*devin/.test(r.text));

  await js(`location.reload()`); await sleep(1500); await until('opened again: helpers are not in the list', `${ready} && (${h.mine})?.querySelectorAll('li').length === 2`); await sleep(1500); ok('and were deleted', Object.values(db()).length === 1); await js(`localStorage.removeItem('team-within')`);
  disconnect();
});
