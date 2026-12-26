// The app runs the commands of Devin: their output shows, and what a subagent leaves running is a background task.
//   REAL_DEVIN=1 node tests/window/run.mjs shells   with the real Devin and its free model
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

const real = Boolean(process.env.REAL_DEVIN);
if (!real) rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test shells'), { until, js, id, key, type, idle } = h, ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const log = `document.querySelector('#scroll .log').textContent`, panel = `${id('environment')}.innerText`, wait = real ? 90000 : 15000;
const sleeping = () => Number(execSync('powershell -NoProfile -Command "@(Get-CimInstance Win32_Process | ? { $_.Name -eq \'sleep.exe\' -and $_.CommandLine -match \'300\' }).Count"').toString());
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await new Promise((r) => setTimeout(r, 1000));
  await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`, 30000);
  if (real) {
    const free = await js(`document.querySelector('#options .model').innerText`); console.log('model:', free);
    if (!/SWE-2.1/.test(free)) throw new Error('FAILED: not the free model');
  }
  const before = sleeping();
  await js(`${id('input')}.focus()`);
  await type(real ? 'Do exactly this. 1: run `echo printed-here; exit 3` with your shell tool. 2: start one subagent and tell it to start `echo up; sleep 300` as a background command with its shell tool, not to wait for it or stop it, and to answer "It runs." 3: say done.' : 'SHELLS');
  await key('Enter');
  if (real) await js(`window.auto = setInterval(() => document.querySelector('.ask .primary')?.click(), 400)`);
  await until('the output shows, not only the exit code', `/printed-here\\s+Exited with code 3/.test([...document.querySelectorAll('#scroll .log pre, #scroll .log .output')].map((x) => x.textContent).join(' ')) || /printed-here\\s+Exited with code 3/.test(${log})`, wait);
  await until('what the subagent left running is listed', `/sleep 300/.test(${panel}) && document.querySelectorAll('#environment .stop').length > 0`, wait);
  await until('the turn is over', idle, wait); await h.shot('shells'); ok('it really runs', sleeping() === before + 1);
  await js(`[...document.querySelectorAll('#environment .stop')].at(-1).click()`);
  await until('stopped', `document.querySelectorAll('#environment .stop').length === 0`); ok('and is really gone', sleeping() === before);
  await js(`clearInterval(window.auto); localStorage.removeItem('agent')`);
});
