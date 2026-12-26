// The code map is made by itself for projects of some size, once, and agents are told to use it there.
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

const log = join(process.argv[3], 'map.log'); Object.assign(process.env, { AIO_CODE_MAP: join(import.meta.dirname, '..', 'fake-map.cmd'), FAKE_MAP_LOG: log }); rmSync(log, { force: true }); rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test mapped'), { until, js, id, key, type, idle, text } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const told = (title) => new Promise((answer) => { const x = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((y) => y.title === title).servers.find((y) => y.name === 'app'), p = spawn(x.command, x.args, { env: { ...process.env, ...Object.fromEntries(x.env.map((e) => [e.name, e.value])) }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); let out = ''; p.stdout.on('data', (d) => { out += d; if (out.includes('\n')) { p.stdin.end(); answer(JSON.parse(out).result.instructions); } }); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`); });
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`, ask = async (t) => { await type(t); await key('Enter'); await until(`answered ${t}`, `${idle} && ${text}.includes('Echo: ${t}')`, 15000); }, fresh = async () => { await js(`document.getElementById('new').click()`); await until('new session', `${ready} && ${id('title')}.textContent === 'New session'`, 15000); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'code-map'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready); await ask('small'); ok('a small project gets no map', !existsSync(log) && !/code map/.test(await told('small')));
  mkdirSync(`${h.repo}\\many`); for (let i = 0; i < 45; i++) writeFileSync(`${h.repo}\\many\\f${i}.ts`, `export const f${i} = ${i};\n`); execSync('git add -A', { cwd: h.repo, stdio: 'ignore' });
  await fresh(); await ask('large'); for (let i = 0; i < 30 && !existsSync(log); i++) await sleep(200); ok('a larger one is indexed', /index_repository.*test mapped/.test(readFileSync(log, 'utf8')), readFileSync(log, 'utf8')); const words = await told('large'); ok('and the agent is told to use it', /has a code map[^]*get_architecture/.test(words), words); ok('in the space Claude leaves for it', words.length < 1900, words.length);
  await fresh(); await ask('third'); await sleep(800); ok('only once', readFileSync(log, 'utf8').trim().split('\n').length === 1); await js(`localStorage.removeItem('agent')`);
});
