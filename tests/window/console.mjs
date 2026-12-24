// While agents, git and sign-in work, no terminal window may appear outside the app.
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
// The observer starts before the app, so that windows appearing at the start are caught too.
const watcher = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'console.ps1')], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
let seen = '';
watcher.stdout.on('data', (d) => { seen += d; });
for (let i = 0; !seen.includes('SIAP'); i++) { if (i > 150) throw new Error('The window observer did not start'); await new Promise((r) => setTimeout(r, 100)); }
const { start } = await import('./lib.mjs');
const h = await start('tes w'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`;
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('start', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await send('WORK'); await until('permission', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('Devin finished', `${idle} && (${last}).includes('Echo: WORK')`);
  await click('#agent'); await h.item('Claude'); await until('switch', `${idle} && ${id('agent-name')}.textContent === 'Claude'`);
  await send('halo'); await until('Claude finished', `${idle} && (${last}).includes('Claude echo: halo')`);
  await click('#toggle-terminal'); await until('terminal inside the app', `/PS /.test(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText)`, 20000);
  // The terminal panel belongs to the user; agents do not depend on it.
  await click('#toggle-terminal'); await send('setelah panel ditutup'); await until('agents work without the terminal panel', `${id('terminal')}.hidden && ${idle} && (${last}).includes('setelah panel ditutup')`);
  await sleep(600); watcher.kill();
  const windows = seen.split(/\r?\n/).filter((x) => x.startsWith('JENDELA'));
  if (windows.length) throw new Error(`FAILED: a terminal window appeared\n${windows.join('\n')}`);
  console.log('OK   no terminal window outside the app');
});
