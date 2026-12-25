// The tools only Devin gets: monitoring a file, telling the user, a workflow with helpers, and the language server.
import { appendFileSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { start, connect, disconnect } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true }); rmSync(process.env.FAKE_LSP_LOG, { force: true });
const h = await start('test helpers'), { until, js, id, key, type, idle, text } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const log = `document.querySelector('#scroll .log').innerText`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, press = (label) => js(`[...document.querySelectorAll('.dialog button')].find((x) => x.textContent === '${label}').click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('helpers'); await key('Enter'); await until('answered', `${idle} && ${text}.includes('Echo: helpers')`, 15000);
  const servers = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((x) => x.title === 'helpers').servers, to = (name) => { const x = servers.find((y) => y.name === name); return connect({ ...x, env: Object.fromEntries(x.env.map((e) => [e.name, e.value])) }); }, wake = to('wake'), code = to('language');

  const file = `${h.repo}\\web.log`; writeFileSync(file, 'error from before\n');
  let r = await wake('monitor', { file: 'web.log', pattern: 'ready|error', note: 'Say the kiwi' }); ok('monitors a file', !r.bad && /web\.log\. Only lines added/.test(r.text), r.text); await until('the user sees it', `/Monitoring web\\.log for ready\\|error[^]*Stop/.test(${log})`);
  appendFileSync(file, 'tick\n\x1b[31mERROR\x1b[0m kiwi broke\n'); await until('Devin hears about it at once', `/New lines in web\\.log\\. Continuing/.test(${log}) && ${idle} && ${text}.includes('ERROR kiwi broke')`, 15000); ok('without the other lines', !await js(`${text}.includes('error from before') || ${text}.includes('tick')`)); await h.shot('monitor');
  appendFileSync(file, 'READY mango\n'); await until('and again', `${idle} && ${text}.includes('READY mango')`, 15000); r = await wake('stop_monitor', {}); ok('stopped', !r.bad, r.text); appendFileSync(file, 'error after\n'); await sleep(3500); ok('quiet after that', !await js(`${text}.includes('error after')`));
  const far = wake('monitor', { file: process.execPath, note: 'x' }); await until('asks for a file outside the project', `/monitor this file/.test(${dialog})`, 5000); await h.shot('monitor-ask'); await press('Cancel'); ok('which can be refused', /did not allow/.test((await far).text));

  r = await wake('notify_user', { title: 'Build is ready', text: 'All 12 tests pass.' }); ok('tells the user', !r.bad && await js(`/Notification: Build is ready\\. All 12 tests pass/.test(${log})`), r.text); await wake('notify_user', { title: 'b' }); await wake('notify_user', { title: 'c' }); ok('not too often', (await wake('notify_user', { title: 'd' })).bad);

  const flow = wake('workflow', { title: 'Look around', note: 'Sum up the mango', steps: [{ id: 'a', title: 'Read the notes', task: 'say kiwi' }, { id: 'b', title: 'Read the code', task: 'say lemon' }, { id: 'c', title: 'Write it down', task: 'say plum', after: ['a', 'b'], changes: true }] });
  await until('asks before a workflow', `/Let Devin run “Look around”[^]*may change files · after “Read the notes” and “Read the code”/.test(${dialog})`, 5000); await h.shot('workflow-ask'); await press('Allow'); r = await flow; ok('started', !r.bad && /3 steps/.test(r.text), r.text);
  await until('helpers show as subagents', `/Read the notes[^]*Read the code/.test(document.getElementById('environment').innerText) || /Read the code[^]*Read the notes/.test(document.getElementById('environment').innerText)`, 10000); await h.shot('workflow');
  await until('Devin gets all results', `/Look around has ended\\. Continuing/.test(${log}) && ${idle} && ${text}.includes('failed: 0') && ${text}.includes('Sum up the mango') && ${text}.includes('say plum')`, 40000); ok('helpers are gone', await js(`JSON.parse(localStorage.getItem('helpers') ?? '[]').length === 0`));

  writeFileSync(`${h.repo}\\src\\app.js`, 'function pay(total) { return total; }\nconst sum = pay(3);\n');
  const first = code('references', { file: 'src/app.js', line: 2, symbol: 'pay' }); await until('asks before the language server starts', `/Let Devin use fake-lsp/.test(${dialog})`, 5000); await h.shot('lsp-ask'); await press('Allow'); r = await first; ok('finds every use', !r.bad && /^2 in 1 files[^]*src\/app\.js\n  1: function pay[^]*  2: const sum/.test(r.text), r.text);
  r = await code('definition', { file: 'src/app.js', line: 2, symbol: 'pay' }); ok('definition', /src\/app\.js:1\n1: function pay/.test(r.text), r.text); r = await code('describe', { file: 'src/app.js', line: 2, symbol: 'pay' }); ok('describes', r.text === 'the word pay', r.text); r = await code('symbols', { file: 'src/app.js' }); ok('symbols', r.text === '1: function pay', r.text);
  r = await code('problems', { file: 'src/app.js' }); ok('no problems', /^No problems found/.test(r.text), r.text); appendFileSync(`${h.repo}\\src\\app.js`, 'WRONG();\n'); r = await code('problems', { file: 'src/app.js' }); ok('sees what was just saved', r.text === 'Error on line 3: WRONG is not defined', r.text);
  r = await code('definition', { file: 'src/app.js', line: 1, symbol: 'sum' }); ok('says where a symbol is instead', r.bad && /It is on line 2/.test(r.text), r.text); r = await code('problems', { file: 'note me.txt' }); ok('unknown files', r.bad && /No language server/.test(r.text), r.text); r = await code('problems', { file: '../../x.js' }); ok('nothing outside the project', r.bad, r.text);
  ok('one server for all of it', readFileSync(process.env.FAKE_LSP_LOG, 'utf8') === 'started\n');
  disconnect(); await js(`localStorage.removeItem('agent')`);
});
