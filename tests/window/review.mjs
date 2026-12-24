// Code review: temuan di kartu percakapan dan di baris diff, diperbaiki atau diabaikan satu per satu.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes review'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const card = `document.querySelector('.ask.review')`, panel = `document.querySelector('.changes')`, press = (box, label) => js(`[...document.querySelectorAll('${box} button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`), last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText`;
const old = Array.from({ length: 40 }, (_, i) => `let x${i} = ${i};`);
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('siap', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('mulai'); await key('Enter'); await until('sesi ada isinya', `${idle} && ${h.text}.includes('mulai')`);
  await type('/code-review'); await key('Enter'); await key('Enter'); await until('tanpa perubahan ditolak', `/There are no changes to review/.test(${id('banner')}.innerText)`);
  writeFileSync(`${h.repo}\\src\\app.js`, ['let a = 1;', 'let b = 4;', ...old].join('\n')); const count = await js(`document.querySelectorAll('.user').length`);
  await click('#toggle-side'); await until('tombol Review', `/Review/.test(${panel}?.querySelector('.git-actions')?.innerText)`); await press('.git-actions', 'Review'); await h.item('Review with Devin');
  await until('kartu hasil', `/Code review\\s*by Devin · 2 problems[^]*src\\/app\\.js[^]*b is off by one[^]*line 2[^]*Old line is wrong/.test(${card}?.innerText)`, 15000); ok('percakapan utama tidak bertambah', await js(`document.querySelectorAll('.user').length`) === count); await h.shot('review');
  await until('temuan di barisnya', `${panel}.querySelector('.diff .finding[data-id="0"]')?.previousElementSibling?.textContent.includes('let b = 4;')`); ok('isinya digambar', await js(`${panel}.querySelector('.finding strong + .about strong')?.textContent === '3'`));
  ok('sesi pembantunya dihapus', !Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).some((s) => s.seen) && await js(`JSON.parse(localStorage.getItem('helpers')).length === 0`));
  await press('.ask.review', 'Walk through'); await until('menuju temuan pertama', `document.activeElement?.dataset.id === '0'`); await click('.review-bar [title="Next finding"]'); await until('berikutnya', `document.activeElement?.dataset.id === '1'`); await h.shot('review-diff');
  await js(`document.activeElement.querySelector('button').click()`); await until('diabaikan di kedua tempat', `!${panel}.querySelector('.finding[data-id="1"]') && /Dismissed/.test(${card}.querySelector('.dismissed').textContent) && /1 finding/.test(${panel}.querySelector('.review-bar').innerText)`);
  await press('.ask.review', 'Fix it'); await until('dikirim ke agent', `${idle} && /Devin reviewed your changes[^]*src\\/app\\.js[^]*line 2: b is off by one/.test(${last})`); await until('tidak ada yang tersisa', `!${panel}.querySelector('.finding') && ${panel}.querySelector('.review-bar').hidden && /Sent to be fixed/.test(${card}.textContent)`);
  writeFileSync(`${h.repo}\\src\\app.js`, '// BERSIH\nlet a = 1;\n'); await sleep(600); await type('/code-review devin'); await key('Enter'); await until('tanpa temuan', `/no problems found/.test(${card}?.innerText) && document.querySelectorAll('.ask.review').length === 1`, 15000);
});
