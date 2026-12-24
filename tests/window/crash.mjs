// The app is ended by force: the Preview's hidden browser and the dev server must not stay behind.
import { rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { start } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test crash'), { until, js, id, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (filter) => Number(execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "${filter}").Count`], { encoding: 'utf8' }).trim());
const browsers = () => count(`Name='msedge.exe' and CommandLine like '%local.duet.app_preview%'`), servers = () => count(`Name='node.exe' and CommandLine like '%crash-server.cjs%'`);
writeFileSync(`${h.repo}\\crash-server.cjs`, `const s = require('http').createServer((q, r) => r.end('<h1>Hello</h1>')); s.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + s.address().port + '/'));`);
writeFileSync(`${h.repo}\\package.json`, JSON.stringify({ scripts: { dev: 'node crash-server.cjs' } }));
let failed = null;
try {
  await until('loaded', 'true'); await js(`['panel', 'saved', 'agent', 'only', 'servers-allowed'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await click('#toggle-side'); await click('.side-bar [title="Open…"]'); await until('menu', `!!document.querySelector('.menu')`); await h.item('Preview'); await until('server found', `/Start dev server/.test(${id('side')}.innerText)`); await js(`[...document.querySelectorAll('#side button')].find((b) => b.textContent.includes('Start dev server')).click()`);
  await until('the page shows', `document.querySelector('#side img, #side canvas')?.getBoundingClientRect().width > 100`, 30000); if (!browsers() || !servers()) throw new Error('FAILED: both run');
  execFileSync('taskkill', ['/F', '/PID', String(h.pid)], { stdio: 'ignore' });
  for (let i = 0; i < 10 && browsers() + servers(); i++) await sleep(500);
  if (browsers() + servers()) throw new Error(`FAILED: left behind: ${browsers()} browser processes, ${servers()} servers`); console.log('OK   nothing stays behind after a crash');
} catch (e) { failed = e; console.log(e.message); execFileSync('taskkill', ['/T', '/F', '/PID', String(h.pid)], { stdio: 'ignore' }); }
process.exit(failed ? 1 : 0);
