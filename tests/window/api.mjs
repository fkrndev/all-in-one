// Devin's tool that waits for a field of a web API, with a stand-in for ego lite and a site that only answers to the token its page holds.
import { createServer } from 'node:http';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, connect, disconnect } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
let status = 'queued', open = true, posts = 0;
const site = createServer((q, r) => {
  if (q.method !== 'GET') posts++;
  if (q.url === '/jobs') return r.end('<p>Jobs</p><i data-asks="/api/me"></i>');
  if (!open || q.headers.authorization !== 'Bearer kiwi-token') { r.writeHead(401); return r.end('{}'); }
  r.setHeader('content-type', 'application/json'); r.end(JSON.stringify([{ job: { status, seen: Date.now(), private: 'mango' } }]));
}).listen(9338);
const h = await start('test api'), { until, js, id, key, type, idle, text } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const log = `document.querySelector('#scroll .log').innerText`, ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`, stops = `[...document.querySelectorAll('#environment .stop')].map((b) => b.ariaLabel).join('|')`;
const server = () => { const x = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((y) => y.title === 'api one').servers.find((y) => y.name === 'wake'); return connect({ ...x, env: Object.fromEntries(x.env.map((e) => [e.name, e.value])) }); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'waits'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready); await type('api one'); await key('Enter'); await until('answered', `${idle} && ${text}.includes('Echo: api one')`, 15000);
  let agent = server(); const job = { url: 'http://127.0.0.1:9338/api/job', page: 'http://127.0.0.1:9338/jobs', fields: ['0.job.status'], note: 'Say the kiwi', every: 10 };
  let r = await agent('when_api_changes', { ...job, page: 'http://localhost:9338/jobs' }); ok('one site only', r.bad && /same site/.test(r.text), r.text); r = await agent('when_api_changes', { ...job, fields: ['nothing.here'] }); ok('says when the field is not there', r.bad && /none of these fields/.test(r.text), r.text);
  r = await agent('when_api_changes', { ...job, repeat: true, until: 'passed|failed' }); ok('reads it with the sign-in of the page', !r.bad && /0\.job\.status: "queued"/.test(r.text), r.text); ok('and gives nothing else', !/kiwi-token|mango/.test(r.text)); await until('the user sees it', `/when 127\\.0\\.0\\.1:9338 has a new answer/.test(${stops})`);
  const files = () => readdirSync(tmpdir()).filter((x) => x.startsWith('aio-watch-')).map((x) => { try { return readFileSync(join(tmpdir(), x), 'utf8'); } catch { return ''; } }).join(); ok('the token is in no file', /queued/.test(files()) && !/kiwi-token/.test(files()));
  status = 'running'; await until('wakes Devin at a change', `${idle} && ${text}.includes('"queued" → "running"') && /has a new answer\\. Continuing/.test(${log})`, 25000); ok('and goes on', await js(`/9338/.test(${stops})`)); ok('the sidebar marks it', await js(`document.querySelector('#sessions .behind')?.textContent === '1'`)); await js(`document.querySelector('#sessions .behind').click()`); await until('and leads to it', `/9338 has a new answer/.test(document.querySelector('.task-view')?.innerText)`); await js(`document.querySelector('#toggle-environment').click()`); await h.shot('api');
  status = 'passed'; await until('ends with the outcome', `${idle} && ${text}.includes('"running" → "passed"') && ${stops} === ''`, 25000);
  r = await agent('after', { seconds: 900, note: 'Tea' }); r = await agent('list_waits', {}); ok('lists its waits', /^\w{8}: Continues by itself at[^]*Tea/.test(r.text), r.text); r = await agent('cancel_wait', { id: r.text.slice(0, 8) }); await until('and cancels them', `${stops} === '' && /It will not continue by itself/.test(${log})`);

  await agent('after', { seconds: 25, note: 'Water the mango' }); disconnect(); await js('location.reload()'); await sleep(1500); await until('started again', ready); await until('goes on in the same conversation', `[...document.querySelectorAll('#sessions li')].some((x) => /api one/.test(x.textContent)) && !JSON.parse(localStorage.getItem('waits') ?? '[]').length`, 45000);
  await js(`(${h.mine}).querySelector('.open').click()`); await until('with the note', `${idle} && ${text}.includes('Water the mango') && ${text}.includes('Echo: api one')`, 15000); ok('only read', posts === 0, posts);
  site.close(); await js(`['agent', 'waits'].forEach((k) => localStorage.removeItem(k))`);
});
