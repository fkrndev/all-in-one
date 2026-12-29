// The task manager: real numbers of this computer, only this app, ending a process of the test, and the numbers next to the icon.
import { spawn } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

const h = await start('test machine'), { until, js, id, click } = h, page = `(document.querySelector('.machine')?.innerText ?? '')`, name = `aio-sleep-${process.pid}`;
const press = (label) => js(`[...document.querySelectorAll('.machine button')].find((b) => b.textContent === '${label}').click()`), row = `[...document.querySelectorAll('.machine tbody tr')].find((r) => r.querySelector('.machine-name')?.title.includes('${name}'))`;
const program = join(h.dir, `${name}.exe`); copyFileSync(join(process.env.SystemRoot, 'System32', 'PING.EXE'), program);
const child = spawn(program, ['-n', '300', '127.0.0.1'], { stdio: 'ignore' }), over = new Promise((r) => child.on('exit', r));
await h.run(async () => {
  try {
    await until('no longer at the bottom left', `!document.querySelector('#utility :is([data-icon="whatsapp"], [data-icon="headset"])') && ${id('open-assist')}.closest('#rail') !== null`);
    await js(`${id('open-machine')}.dispatchEvent(new PointerEvent('pointerenter'))`); await until('four numbers next to the icon', `/^CPU \\d+%\\s+Memory [1-9]\\d?%\\s+Disk \\d+%\\s+Network \\d+%$/.test(document.querySelector('#machine-tip:popover-open')?.innerText.trim())`, 15000); await h.shot('machine-tip');
    await js(`${id('open-machine')}.dispatchEvent(new PointerEvent('pointerleave'))`); await until('gone with the mouse', `!document.querySelector('#machine-tip:popover-open')`);
    await click('#open-machine'); await until('processes with numbers', `document.querySelectorAll('.machine tbody tr').length > 15 && /\\d+%\\s*Memory/.test(${page})`, 20000); await h.shot('machine-processes');
    await press('This app and what it started'); await until('only this app', `[...document.querySelectorAll('.machine-name')].some((x) => x.title === 'aio-test.exe') && !/explorer/i.test(${page}) && !(${row})`);
    await until('live app total and a separate column for desktop windows', "document.querySelector('.machine-total')?.innerText.includes('CPU') && document.querySelector('.machine-comparison')?.innerText.includes('Separate desktop GUI')");
    await until('the running agent and its child are counted', "document.querySelector('.machine-comparison tbody tr td')?.innerText.includes('CPU') && [...document.querySelectorAll('.machine-list tbody .machine-name')].some(x => /Devin.*node/i.test(x.innerText))");
    await h.shot('machine-app');
    await press('All'); await js(`(() => { const f = document.querySelector('.machine input'); f.value = '${name}'; f.dispatchEvent(new Event('input')); })()`); await until('finds one', `document.querySelectorAll('.machine tbody tr').length === 1 && !!(${row})`, 10000);
    await js(`(${row}).click()`); await press('End task'); await until('asks first', `/End ${name}\\?[^]*not saved/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`);
    if (await Promise.race([over, new Promise((r) => setTimeout(() => r('still there'), 10000))]) === 'still there') throw new Error('FAILED: the process was not ended'); console.log('OK   ended');
    await until('and gone from the list', `!(${row})`, 10000);
    await press('Performance'); await until('all parts', `/CPU[^]*Memory[^]*Disk 0[^]*Logical processors[^]*Up time/.test(${page}) && document.querySelectorAll('.machine-cores i').length > 0`); await until('a line grows', `document.querySelector('.machine-graph .line')?.getAttribute('d').split('L').length > 3`, 15000); await h.shot('machine-performance');
    await js(`[...document.querySelectorAll('.machine-parts button')].find((b) => /^Memory/.test(b.innerText)).click()`); await until('memory', `/Committed[^]*Cached/.test(${page})`);
    await click('#open-machine'); await until('the icon closes it again', `!document.querySelector('.machine')`);
  } finally { child.kill(); }
});
