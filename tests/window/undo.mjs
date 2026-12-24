// Undo, fork, dan sisa kuota di sesi Claude.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes r'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, app = `${h.repo}\\src\\app.js`, made = `${h.repo}\\src\\new.txt`;
const users = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.innerText.trim()).join('|')`, able = `[...document.querySelectorAll('.step-actions')].filter((x) => !x.hidden).length`, ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
const act = (n, title) => js(`document.querySelectorAll('.message')[${n}].querySelector('[title^="${title}"]').click()`), confirm = () => js(`document.querySelector('.dialog .danger-fill').click()`), empty = () => js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000);
  await until('sesi Claude', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  await send('satu'); await until('pesan 1', `${idle} && (${last}).includes('Claude echo: satu') && ${able} === 1`);
  await send('WORK'); await until('izin', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('pesan 2', `${idle} && (${last}).includes('Claude echo: WORK') && ${able} === 2`); ok('file berubah', /a = 10/.test(readFileSync(app, 'utf8')) && existsSync(made));
  await send('tiga MEMORY'); await until('pesan 3', `${idle} && (${last}).includes('Memory: satu,WORK.') && ${able} === 3`);

  await act(1, 'Revert'); await until('rencananya ditampilkan dulu', `/Restore\\s*src\\\\app\\.js[^]*Ran\\s*ping/.test(document.querySelector('.dialog')?.innerText)`); await h.shot('undo'); await confirm();
  await until('percakapan kembali ke sebelumnya', `${users} === 'satu' && ${id('input')}.value === 'WORK' && ${able} === 1 && ${ready}`); ok('file ikut kembali', /a = 1;/.test(readFileSync(app, 'utf8')) && !existsSync(made)); await empty();
  await send('empat MEMORY'); await until('Claude lupa yang dibatalkan', `${idle} && (${last}).includes('Memory: satu.')`);
  await js(`location.reload()`); await sleep(1000); await until('dibuka lagi', `${ready} && !!(${h.mine})?.querySelector('li')`); await js(`(${h.mine}).querySelector('.open').click()`); await until('riwayatnya tetap benar', `${users} === 'satu|empat MEMORY' && ${able} === 2 && ${ready}`);
  await send('lima MEMORY'); await until('ingatannya juga', `${idle} && (${last}).includes('Memory: satu,empat.')`);

  await act(0, 'Fork'); await until('cabang dari pesan pertama', `${users} === 'satu' && ${id('title')}.textContent === 'satu (fork)' && ${ready}`); await send('enam MEMORY'); await until('cabang hanya tahu sampai sana', `${idle} && (${last}).includes('Memory: satu.')`); ok('sesi aslinya tetap ada', await js(`(${h.mine}).querySelectorAll('li').length === 2`));
  await act(0, 'Revert'); await until('minta pastikan', `!!document.querySelector('.dialog .danger-fill')`); await confirm(); await until('pesan pertama pun bisa dibatalkan', `${users} === '' && ${id('input')}.value === 'satu' && ${ready}`); await empty(); await send('tujuh MEMORY'); await until('mulai bersih', `${idle} && (${last}).includes('Memory: empty.') && ${users} === 'tujuh MEMORY'`);

  const row = `[...document.querySelectorAll('#environment div')].find((x) => /^\\s*Plan usage/.test(x.innerText))?.innerText`; await until('sisa kuota di panel', `/41%/.test(${row})`);
  await send('/usage'); await until('rincian kuota', `/5-hour limit\\s*23% used · resets \\d\\d:\\d\\d[^]*Weekly limit\\s*41% used/.test(document.querySelector('.usage-view')?.innerText)`); await h.shot('kuota'); await click('#toggle-environment');
  await send('NEARLY'); await until('diingatkan sebelum habis', `${idle} && /Claude has used 92% of its 5-hour limit[^]*Switch to Devin/.test([...document.querySelectorAll('.offer')].at(-1)?.innerText) && /92%/.test(${row})`);
  await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('pindah lewat pengingat', `${idle} && ${id('agent-name')}.textContent === 'Devin' && ${ready}`);
  await send('/usage'); await until('Devin: tautan ke halaman kuotanya', `/Devin shows your remaining quota/.test(document.querySelector('.usage-view')?.innerText) && !!document.querySelector('.usage-view a[href*="app.devin.ai"]')`);
});
