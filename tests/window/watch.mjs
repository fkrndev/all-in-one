// Devin's tool that waits for a web page to change, with a stand-in for ego lite. The script it runs is the real one.
import { createServer } from 'node:http';
import { readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, connect, disconnect } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
let list = ['first message'];
const site = createServer((q, r) => { if (q.url === '/away') { r.writeHead(302, { location: 'http://localhost:9337/' }); return r.end(); } r.end(`<p>clock ${Date.now()}</p>${list.map((x) => `<p id="list">${x}</p>`).join('')}`); }).listen(9337);
const h = await start('test watch'), { until, js, id, key, type, idle, text } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
// The app the developer uses may be watching pages too, so only files about this test's page count.
const log = `document.querySelector('#scroll .log').innerText`, mine = (x) => { try { return /first message/.test(readFileSync(join(tmpdir(), x), 'utf8')); } catch { return false; } }, left = () => readdirSync(tmpdir()).filter((x) => x.startsWith('aio-watch-') && mine(x)).length, before = left();
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('watch it'); await key('Enter'); await until('answered', `${idle} && ${text}.includes('Echo: watch it')`, 15000);
  const saved = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((x) => x.title === 'watch it').servers.find((x) => x.name === 'wake'), agent = connect({ ...saved, env: Object.fromEntries(saved.env.map((e) => [e.name, e.value])) });
  const args = { url: 'http://127.0.0.1:9337/', selector: '#list', note: 'Say the new kiwi', every: 5 };
  let r = await agent('when_page_changes', { ...args, selector: '#none' }); ok('says when nothing matches', r.bad && /Nothing on the page matches/.test(r.text), r.text);
  r = await agent('when_page_changes', { ...args, url: 'http://127.0.0.1:9337/away' }); ok('does not read another site', r.bad && /leads to http:\/\/localhost:9337/.test(r.text), r.text);
  r = await agent('when_page_changes', args); ok('watches, and says what is there', !r.bad && /first message/.test(r.text) && !/clock/.test(r.text), r.text); await until('the user sees it', `/Continues by itself when 127\\.0\\.0\\.1:9337 changes[^]*Cancel/.test(${log})`); await h.shot('watching');
  await sleep(7000); ok('stays quiet while nothing changes', await js(`${idle} && !/changed\\. Continuing/.test(${log})`));
  list.push('a kiwi arrived'); await until('Devin continues with the new text', `/127\\.0\\.0\\.1:9337 changed\\. Continuing/.test(${log}) && ${idle} && ${text}.includes('a kiwi arrived') && ${text}.includes('Say the new kiwi')`, 20000); await h.shot('changed');
  list.push('in between'); r = await agent('when_page_changes', args); ok('nothing in between is missed', /already changed[^]*in between/.test(r.text) && !/first message/.test(r.text), r.text);
  r = await agent('when_page_changes', args); ok('watches again', !r.bad && /End your turn now/.test(r.text), r.text); await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('canceled', `/is no longer watched/.test(${log})`); list.push('unseen'); await sleep(7000); ok('nothing comes after that', !await js(`${text}.includes('unseen')`)); ok('no files are left', left() === before, left() - before);

  r = await agent('when_page_changes', { ...args, url: 'http://localhost.:9337/' }); ok('another site is watched without a question', !r.bad && /End your turn now/.test(r.text) && await js(`!document.querySelector('.dialog')`), r.text); await until('and the user sees which', `/Continues by itself when localhost\\.:9337 changes/.test(${log})`); await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('and can cancel it', `/localhost\\.:9337 is no longer watched/.test(${log})`);
  const goal = { ...args, until: 'passed|failed' }; r = await agent('when_page_changes', goal); ok('waits for an outcome', !r.bad && /when it matches passed\|failed/.test(r.text), r.text); const turns = await js(`document.querySelectorAll('#scroll .turn, #scroll .user').length`); list.push('step 2 of 3'); await sleep(9000); ok('a step in between does not wake Devin', await js(`${idle} && !${text}.includes('step 2 of 3') && document.querySelectorAll('#scroll .turn, #scroll .user').length === ${turns}`));
  list.push('checks failed'); await until('the outcome does', `${idle} && ${text}.includes('checks failed')`, 20000); r = await agent('when_page_changes', goal); ok('says at once when it is already there', /already shows it[^]*checks failed/.test(r.text), r.text);
  disconnect(); site.close(); await js(`localStorage.removeItem('agent')`);
});
