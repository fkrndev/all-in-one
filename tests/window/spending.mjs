// The usage report. REAL_USAGE=1 reads the histories of this computer instead, to see how long that takes.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { start } from './lib.mjs';

const real = Boolean(process.env.REAL_USAGE), book = join(process.env.LOCALAPPDATA, 'local.duet.app', 'spending.json');
if (real) Object.assign(process.env, { AIO_CLAUDE_CONFIG: join(homedir(), '.claude'), AIO_CODEX_HOME: join(homedir(), '.codex'), AIO_DEVIN_CONFIG: join(process.env.APPDATA, 'devin') });
else {
  const claude = join(process.env.AIO_CLAUDE_CONFIG, 'projects', 'p'), codex = join(process.env.AIO_CODEX_HOME, 'sessions', '2026'), at = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString();
  mkdirSync(claude, { recursive: true }); mkdirSync(codex, { recursive: true });
  writeFileSync(join(claude, 'a.jsonl'), Array.from({ length: 25 }, (_, i) => `${JSON.stringify({ type: 'assistant', timestamp: at(i), message: { id: `m${i}`, model: i % 3 ? 'claude-opus-5-6' : 'claude-haiku-5-5', usage: { input_tokens: 1000, cache_read_input_tokens: 40_000 + i * 3000, cache_creation_input_tokens: 2000, output_tokens: 3000 } } })}\n`).join(''));
  const muse = join(process.env.AIO_MUSE_HOME, 'sessions'); mkdirSync(muse, { recursive: true }); writeFileSync(join(muse, 'c.jsonl'), `${JSON.stringify({ at: at(20), update: { sessionUpdate: 'turn_end' } })}\n`.repeat(4));
  writeFileSync(join(codex, 'b.jsonl'), `${JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.3-astra' } })}\n${Array.from({ length: 6 }, (_, i) => `${JSON.stringify({ type: 'event_msg', timestamp: at(6 - i), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 30_000 * (i + 1), cached_input_tokens: 20_000 * (i + 1), output_tokens: 900 * (i + 1) }, last_token_usage: { input_tokens: 30_000, cached_input_tokens: 20_000, output_tokens: 900 } } } })}\n`).join('')}`);
}
// What is counted is kept in the data folder of the installed app, which must not mix with this.
rmSync(book, { force: true });
const h = await start('test spending'), { until, js, id } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); }, page = `document.querySelector('.spending').innerText`;
await h.run(async () => {
  try {
    await js(`['panel', 'saved', 'agent', 'only', 'open-turns'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`, 20000);
    const t = Date.now(); await js(`${id('more')}.click()`); await h.item('Usage'); await until('numbers show', `/By model/.test(${page})`, real ? 60000 : 15000); console.log('first numbers after', Date.now() - t, 'ms');
    await until('all is read', `!/Still reading/.test(${page})`, real ? 280000 : 15000); console.log('all after', Date.now() - t, 'ms'); await h.shot('spending');
    if (!real) {
      ok('both agents and their models', await js(`/claude-opus-5-6/.test(${page}) && /claude-haiku-5-5/.test(${page}) && /gpt-6\\.3-astra/.test(${page})`), await js(page)); ok('35 answers', await js(`/· 35 answers/.test(${page})`), await js(page));
      ok('Muse with its answers only', await js(`[...document.querySelectorAll('.chart-table tr')].some((r) => /^\\s*Muse\\s+4\\s+–/.test(r.innerText)) && /does not say how many tokens/.test(${page})`), await js(page)); ok('no message box on a page', await js(`getComputedStyle(${id('composer')}).display === 'none'`));
      await js(`[...document.querySelectorAll('.segments button')].find((b) => b.textContent === '7 days').click()`); await until('a shorter period', `/Last 7 days/.test(${page}) && !/35 answers/.test(${page})`);
    }
    const again = Date.now(); await js(`${id('more')}.click()`); await h.item('Usage'); await sleep(300); await until('the second time it is quick', `/By model/.test(${page}) && !/Still reading/.test(${page})`); console.log('second time', Date.now() - again, 'ms');
  } finally { rmSync(book, { force: true }); }
});
