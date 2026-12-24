// Kartu perubahan di akhir giliran, Undo dan Redo, tombol di bawah jawaban, dan saran langkah berikutnya.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes w'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`GAGAL: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && !document.querySelector('#mode button').disabled`, cards = `[...document.querySelectorAll('#scroll .turn-card')]`, last = `(${cards}.at(-1)?.innerText.replace(/\\s+/g, ' ') ?? '')`, app = `${h.repo}\\src\\app.js`, made = `${h.repo}\\src\\new.txt`, shell = `${h.repo}\\dari-perintah.txt`, note = `${h.repo}\\catatan saya.txt`;
const send = async (t) => { await type(t); await key('Enter'); }, press = (text) => js(`[...${cards}.at(-1).querySelectorAll('button')].find((b) => b.textContent === '${text}').click()`), read = (p) => readFileSync(p, 'utf8'), kinds = `[...document.querySelectorAll('#scroll .log > *')].map((x) => x.className.split(' ')[0]).join()`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'turns'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('sesi Claude', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  await send('halo'); await until('jawaban dengan tombol dan waktu, tanpa kartu', `${idle} && document.querySelectorAll('#scroll .foot').length === 1 && /just now/.test(document.querySelector('.foot').innerText) && ${cards}.length === 0`);
  const before = read(app); await send('WORK'); await until('izin', `!!document.querySelector('.ask .primary')`); writeFileSync(shell, 'satu\ndua\n'); rmSync(note); await js(h.allow);
  await until('kartunya', `${idle} && /Changed 4 files \\+\\d+ −\\d+ View changes Undo/.test(${last})`); ok('termasuk yang diubah lewat perintah, dengan tanda baru dan dihapus', await js(`/app\\.js/.test(${last}) && /new\\.txt A/.test(${last}) && /dari-perintah\\.txt A/.test(${last}) && /catatan saya\\.txt D/.test(${last})`), await js(last)); await h.shot('kartu');
  ok('urutannya: jawaban, kartu, tombol', await js(`/agent,turn-card,foot$/.test(${kinds})`), await js(kinds)); await until('ringkasan di panel Environment', `/Changes\\s*\\+\\d+ −\\d+\\s*Commit or PR/.test(${id('environment')}.innerText)`);
  ok('git pengguna tidak berubah', execSync('git diff --cached --name-only', { cwd: h.repo }).toString() === '');

  const after = read(app); await press('Undo'); await until('dibatalkan', `/Undone: 4 files/.test(${last}) && /Redo/.test(${last})`); ok('file kembali, percakapan tetap', read(app) === before && !existsSync(made) && !existsSync(shell) && existsSync(note) && await js(`document.querySelectorAll('#scroll .user').length === 2`));
  await press('Redo'); await until('dikembalikan', `/Changed 4 files/.test(${last})`); ok('sama seperti tadi', read(app) === after && existsSync(made) && existsSync(shell) && !existsSync(note));
  writeFileSync(app, 'suntinganku\n'); await press('Undo'); await until('tidak menimpa suntingan pengguna diam-diam', `/Undo over newer changes[^]*src\\/app\\.js/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); await sleep(400); ok('batal: tidak ada yang berubah', read(app) === 'suntinganku\n' && existsSync(made));
  await press('Undo'); await until('ditanya lagi', `!!document.querySelector('.dialog')`); await js(`document.querySelector('.dialog .danger-fill').click()`); await until('dipastikan', `/Undone/.test(${last})`); ok('semuanya kembali', read(app) === before && !existsSync(made));

  await js(`location.reload()`); await sleep(1000); await until('dibuka lagi', `${ready} && !!(${h.mine})?.querySelector('li')`); await js(`(${h.mine}).querySelector('.open').click()`); await until('kartu dan tombolnya masih ada di tempatnya', `/Undone: 4 files/.test(${last}) && document.querySelectorAll('#scroll .foot').length === 2 && /agent,turn-card,foot$/.test(${kinds})`); await press('Redo'); await until('Redo masih bisa', `/Changed 4 files/.test(${last})`); ok('filenya', read(app) === after);
  await js(`[...${cards}.at(-1).querySelectorAll('.turn-row')].find((x) => /app\\.js/.test(x.textContent)).click()`); await until('file dibuka di panel', `/app\\.js/.test(document.querySelector('#side .tab.on')?.innerText)`); await click('#toggle-side');

  await send('SARAN halo'); await until('saran langkah berikutnya', `${idle} && document.querySelector('.suggest')?.innerText.trim() === 'jalankan tesnya'`); await h.shot('saran'); await click('.suggest'); await until('masuk ke kotak pesan, tidak langsung terkirim', `${id('input')}.value.trim() === 'jalankan tesnya' && document.querySelectorAll('#scroll .user').length === 3`); await key('Enter'); await until('hilang setelah pesan baru', `${idle} && !document.querySelector('.suggest') && document.querySelectorAll('#scroll .user').length === 4`);

  await js(`localStorage.setItem('agent', '"devin"')`); await click('#new'); await until('sesi Devin', `${ready} && ${id('agent-name')}.textContent === 'Devin'`); writeFileSync(app, before); rmSync(made, { force: true }); await send('WORK'); await until('izin Devin', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('kartu di Devin juga', `(document.querySelector('.ask .primary')?.click(), ${idle}) && /Changed 2 files/.test(${last})`, 15000); ok('hanya giliran ini, bukan semua yang belum di-commit', !await js(`/dari-perintah/.test(${last})`));
  await send('SLOW'); await sleep(900); await h.shot('bekerja'); await click('#send'); await until('berhenti', idle, 8000); await send('SLOW'); await sleep(50); await click('#send'); await until('dihentikan tepat setelah dikirim', idle, 8000);
  await js(`localStorage.removeItem('panel')`);
});
