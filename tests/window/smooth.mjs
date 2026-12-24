// Animation must stay smooth while a long answer streams in.
import { readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('tes q'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name, info); };
await h.run(async () => {
  await js(`['panel', 'agent'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && document.querySelector('#mode button')?.disabled === false`); await type('SLOW'); await key('Enter'); await until('working', `!!document.querySelector('.status .spark') && !!document.querySelector('.orbit')`); await sleep(1200);
  // A 60 KB answer with code, tables and lists, in small pieces like the real thing.
  const sid = Object.keys(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8')))[0];
  const r = JSON.parse(await js(`(async (sessionId) => {
    const part = '## Bagian\\n\\nPenjelasan **panjang** dengan \`kode\` dan [tautan](https://a.b).\\n\\n- satu\\n- dua\\n- tiga\\n\\n\`\`\`js\\n' + 'const a = hitung(1, "dua"); // komentar\\n'.repeat(14) + '\`\`\`\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\n', text = part.repeat(70), { emit } = window.__TAURI__.event;
    const spark = document.querySelector('.status .spark'), orbit = document.querySelector('.orbit'); let frames = 0, worst = 0, last = performance.now(), stop = false; const gaps = []; (function tick(now) { gaps.push(now - last); last = now; frames++; if (!stop) requestAnimationFrame(tick); })(last);
    const t0 = performance.now(); for (let i = 0; i < text.length; i += 90) { emit('update', { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: text.slice(i, i + 90) } } }); await new Promise((r) => setTimeout(r, 5)); } const time = performance.now() - t0; stop = true; gaps.sort((a, b) => b - a);
    return JSON.stringify({ kb: Math.round(text.length / 1024), detik: +(time / 1000).toFixed(1), fps: Math.round(frames / time * 1000), terlama: Math.round(gaps[0]), macet: gaps.filter((g) => g > 100).length, sama: spark.isConnected && spark === document.querySelector('.status .spark') && orbit === document.querySelector('.orbit') });
  })(${JSON.stringify(sid)})`)); console.log('UKUR', JSON.stringify(r)); ok('the animation is never made again', r.sama); ok('stays smooth', r.fps >= 40 && r.macet <= 4, JSON.stringify(r)); await click('#send'); await until('stopped here', idle);
});
