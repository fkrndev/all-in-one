// The code map is made by itself for projects of some size, once, and agents are told to use it there.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask as request, start } from './lib.mjs';

const log = join(process.argv[3], 'map.log'); Object.assign(process.env, { AIO_CODE_MAP: join(import.meta.dirname, '..', 'fake-map.cmd'), FAKE_MAP_LOG: log }); rmSync(log, { force: true }); rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test mapped'), { until, js, id, key, type, idle, text } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const told = async (title) => (await request(Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((y) => y.title === title).servers.find((y) => y.name === 'app'), 'initialize')).instructions;
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`, ask = async (t) => { await type(t); await key('Enter'); await until(`answered ${t}`, `${idle} && ${text}.includes('Echo: ${t}')`, 15000); }, fresh = async () => { await js(`document.getElementById('new').click()`); await until('new session', `${ready} && ${id('title')}.textContent === 'New session'`, 15000); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'code-map'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready); await ask('small'); ok('a small project gets no map', !existsSync(log) && !/code map/.test(await told('small')));
  mkdirSync(`${h.repo}\\many`); for (let i = 0; i < 45; i++) writeFileSync(`${h.repo}\\many\\f${i}.ts`, `export const f${i} = ${i};\n`); execSync('git add -A', { cwd: h.repo, stdio: 'ignore' });
  await fresh(); await ask('large'); for (let i = 0; i < 30 && !existsSync(log); i++) await sleep(200); ok('a larger one is indexed', /index_repository.*test mapped/.test(readFileSync(log, 'utf8')), readFileSync(log, 'utf8')); const words = await told('large'); ok('and the agent is told to use it', /has a code map[^]*get_architecture/.test(words), words); ok('in the space Claude leaves for it', words.length < 1900, words.length);
  writeFileSync(`${h.repo}\\many\\big.ts`, 'x'.repeat(2400)); const map = `[...document.querySelectorAll('#environment .row')].find((r) => r.querySelector('.label')?.textContent === 'Code map')`;
  await until('says that it was not used', `/not used/.test(${map}?.innerText)`); await ask('LOOKUP'); await until('an estimate of what it saved', `/≈ 99% saved/.test(${map}?.innerText) && /estimate/.test(${map}.title)`); await h.shot('map-saved');
  await fresh(); await ask('third'); await sleep(800); ok('only once', readFileSync(log, 'utf8').trim().split('\n').length === 1); await js(`localStorage.removeItem('agent')`);
});
