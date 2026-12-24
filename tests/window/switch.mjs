// Satu sesi dikerjakan bergantian oleh Devin dan Claude.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes p'), { until, js, id, key, type, shot, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, log = `document.querySelector('#scroll .log').innerText`, app = `${h.repo}\\src\\app.js`, code = () => readFileSync(app, 'utf8');
const last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, lines = `[...document.querySelectorAll('.switched span')].map((x) => x.textContent).join()`;
const users = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.innerText.trim()).join('|')`, mode = `document.querySelector('#mode button').textContent`;
const press = (box, label) => js(`[...document.querySelectorAll('${box} button')].findLast((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
const to = async (agent, count) => { await click('#agent'); await h.item(agent); await until(`pindah ke ${agent}`, `${idle} && ${id('agent-name')}.textContent === '${agent}' && document.querySelectorAll('.switched').length === ${count} && document.querySelector('#mode button')?.disabled === false`); };
const git = (args) => execSync(`git ${args}`, { cwd: h.repo, encoding: 'utf8' });

await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000);
  await until('mulai dari Devin', `!${id('input')}.disabled && ${id('agent-name')}.textContent === 'Devin' && !!document.querySelector('#options .model')`);
  await send('WORK'); await until('izin', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('Devin selesai', `${idle} && (${last}).includes('Echo: WORK')`);
  await js(`document.querySelector('#mode button').click()`); await h.item('Bypass'); await until('Devin memakai Bypass', `/Bypass/.test(${mode})`);
  const status = git('status --porcelain');

  await to('Claude', 1); ok('percakapan Devin tetap di layar', await js(`${users} === 'WORK' && ${log}.includes('Echo: WORK')`)); ok('izin tidak ikut pindah', await js(`${mode} === 'Ask'`)); ok('git pengguna tidak berubah', git('status --porcelain') === status);
  await send('SHOWNOTE halo'); await until('Claude menjawab di sesi yang sama', `${idle} && (${last}).includes('Claude echo: SHOWNOTE halo')`);
  const note = await js(last); 
  ok('catatan berisi pesan, jawaban, tugas, dan file', /switched this session from Devin to you, Claude/.test(note) && /User: WORK/.test(note) && /Devin: Echo: WORK/.test(note.replace(/\*/g, '')) && /\[completed\] Run ping/.test(note) && /src\\app\.js/.test(note) && /Use your own tools, skills/.test(note));
  ok('catatan tidak tampil sebagai pesan pengguna', await js(`${users} === 'WORK|SHOWNOTE halo'`)); await shot('pindah');
  const full = note.match(/is in (.*?\.md)\./)[1]; ok('percakapan lengkap tersimpan sebagai file', /## User\n\nWORK/.test(readFileSync(full, 'utf8')) && /ping -n 5/.test(readFileSync(full, 'utf8')));
  await send('SHOWNOTE kedua'); await until('catatan hanya dikirim sekali', `${idle} && (${last}).includes('Note: none')`);

  writeFileSync(app, 'let a = 99;\n'); await press('.switched', 'Restore files'); await until('daftar file yang akan kembali', `/Restore\\s*src\\/app\\.js/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`);
  await until('file dikembalikan', `/1 file was restored/.test(${log})`); ok('isinya seperti saat pindah', /a = 10/.test(code()));
  await press('.offer', 'Undo'); await until('minta pastikan lagi', `!!document.querySelector('.dialog .danger-fill')`); await js(`document.querySelector('.dialog .danger-fill').click()`); await until('pemulihan bisa dibatalkan', `document.querySelectorAll('.offer').length === 2`); ok('isi terbaru kembali', /a = 99/.test(code()));

  await to('Devin', 2); ok('Bypass lama tidak menyala sendiri', await js(`!/Bypass/.test(${mode})`));
  await send('SHOWNOTE balik'); await until('Devin menjawab lagi', `${idle} && (${last}).includes('Echo: SHOWNOTE balik')`);
  const back = await js(last); ok('Devin hanya diberi tahu selama ia pergi', /You already know the earlier part/.test(back) && /Conversation\s+User: SHOWNOTE halo/.test(back));
  const undoable = `[...document.querySelectorAll('.step-actions')].filter((x) => !x.hidden).length`; ok('sebelum titik pindah tidak bisa di-revert', await js(`${undoable} === 0`));
  await send('lagi'); await until('sesudahnya bisa', `${idle} && ${undoable} === 1`);
  const badge = `(${h.mine}).querySelector('.who')`; ok('satu baris di sidebar', await js(`(${h.mine}).querySelectorAll('li').length === 1 && ${badge}.title === 'Shared by Devin and Claude'`));
  await press('#agent-filter', 'Claude'); await until('muncul juga di filter Claude', `(${h.mine})?.querySelectorAll('li').length === 1`); await press('#agent-filter', 'All');

  const before = await js(users);
  await js(`location.reload()`); await sleep(1000); await until('aplikasi dibuka lagi', `!${id('input')}.disabled && (${h.mine})?.querySelectorAll('li').length === 1`); await js(`(${h.mine}).querySelector('.open').click()`);
  await until('percakapan utuh dan urut', `${users} === ${JSON.stringify(before)} && ${lines} === 'Devin → Claude,Claude → Devin' && ${log}.indexOf('Echo: WORK') < ${log}.indexOf('Claude echo: SHOWNOTE halo') && ${log}.indexOf('SHOWNOTE kedua') < ${log}.indexOf('Echo: SHOWNOTE balik') && document.querySelector('#mode button')?.disabled === false`);
  await until('revert tetap dibatasi', `${undoable} === 1`); await shot('pindah-dimuat');
  await send('setelah muat'); await until('Devin melanjutkan', `${idle} && (${last}).includes('Echo: setelah muat')`);

  await send('QUOTA tolong selesaikan'); await until('tawaran pindah saat kuota habis', `${idle} && /Devin is out of quota\\.[^]*Continue with Claude/.test([...document.querySelectorAll('.offer')].at(-1)?.innerText)`); ok('tidak pindah sendiri', await js(`${id('agent-name')}.textContent === 'Devin'`)); await shot('kuota-habis');
  await press('.offer', 'Continue with Claude'); await until('Claude meneruskan pesan yang tertunda', `${idle} && ${id('agent-name')}.textContent === 'Claude' && (${last}).includes('Claude echo: Continue where Devin stopped.')`);
  const rest = await js(last); ok('Claude tahu apa yang belum selesai', /User: QUOTA tolong selesaikan/.test(rest) && /stopped before finishing/.test(rest) && /Conversation\s+User: SHOWNOTE balik/.test(rest));

  await to('Devin', 4); await send('BACKGROUND'); await until('tugas latar berjalan', `${idle} && document.querySelectorAll('#environment .stop').length >= 1`); await click('#agent'); await h.item('Claude'); await until('diminta menghentikan tugas latar', `/Only one agent works on the files/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`);
  await until('berhenti dulu, baru pindah', `${idle} && ${id('agent-name')}.textContent === 'Claude' && !document.querySelector('#environment .stop')`, 15000);

  await js(`${id('title-menu')}.click()`); await h.item('Rename'); await until('ganti nama', `!!document.querySelector('.dialog input')`); await js(`document.querySelector('.dialog input').value = 'Gabungan'`); await js(`document.querySelector('.dialog [type=submit]').click()`); await until('nama baru', `${id('title')}.textContent === 'Gabungan'`);
  ok('titik aman tersimpan di luar cabang', git('for-each-ref refs/all-in-one').trim().split('\n').length >= 4 && git('branch -a').trim() === '* main');
  await h.clean(); ok('hapus membersihkan kedua agent dan titik aman', git('for-each-ref refs/all-in-one').trim() === '' && Object.keys(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).length === 0);
});
