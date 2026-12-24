// Selama agent, git, dan login bekerja, tidak boleh ada jendela terminal yang muncul di luar aplikasi.
import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
// Pengamat dijalankan sebelum aplikasinya, supaya jendela yang muncul saat mulai pun tertangkap.
const watcher = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'console.ps1')], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
let seen = '';
watcher.stdout.on('data', (d) => { seen += d; });
for (let i = 0; !seen.includes('SIAP'); i++) { if (i > 150) throw new Error('Pengamat jendela tidak mau mulai'); await new Promise((r) => setTimeout(r, 100)); }
const { start } = await import('./lib.mjs');
const h = await start('tes w'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`;
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('mulai', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await send('WORK'); await until('izin', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('Devin selesai', `${idle} && (${last}).includes('Echo: WORK')`);
  await click('#agent'); await h.item('Claude'); await until('pindah', `${idle} && ${id('agent-name')}.textContent === 'Claude'`);
  await send('halo'); await until('Claude selesai', `${idle} && (${last}).includes('Claude echo: halo')`);
  await click('#toggle-terminal'); await until('terminal di dalam aplikasi', `/PS /.test(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText)`, 20000);
  // Panel terminal hanya milik pengguna; agent tidak bergantung padanya.
  await click('#toggle-terminal'); await send('setelah panel ditutup'); await until('agent tetap bekerja tanpa panel terminal', `${id('terminal')}.hidden && ${idle} && (${last}).includes('setelah panel ditutup')`);
  await sleep(600); watcher.kill();
  const windows = seen.split(/\r?\n/).filter((x) => x.startsWith('JENDELA'));
  if (windows.length) throw new Error(`GAGAL: jendela terminal muncul\n${windows.join('\n')}`);
  console.log('OK   tidak ada jendela terminal di luar aplikasi');
});
