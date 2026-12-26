// One small task for the real Muse; it uses a little of the plan. Needs a sign-in: REAL_MUSE=1 AIO_MUSE_HOME=<folder with .config/muse-cli> node tests/window/run.mjs muse-real
import { readFileSync } from 'node:fs';
import { start } from './lib.mjs';

const h = await start('test real'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = `(document.querySelector('#scroll .log')?.textContent ?? '')`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'open-turns'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"muse"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && ${id('agent-name')}.textContent === 'Muse'`, 20000);
  const t = Date.now(); await js(`${id('input')}.focus()`); await type('In src/app.js, set b to the value a has now plus 40. Then print the file with a command to check it.'); await key('Enter');
  await until('done', `(document.querySelector('.ask .primary')?.click(), ${idle} && ${log}.length > 100)`, 180000); await sleep(500); await h.shot('muse-real');
  console.log(`after ${((Date.now() - t) / 1000).toFixed(0)} s:`, readFileSync(`${h.repo}\\src\\app.js`, 'utf8').replace(/\n/g, ' | '), '\n', (await js(log)).slice(0, 1500)); await js(`localStorage.removeItem('agent')`);
});
