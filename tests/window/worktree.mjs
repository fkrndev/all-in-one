// Dua sesi di proyek yang sama tanpa berebut file: yang satu bekerja di worktree.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_GH_STATE]) rmSync(file, { force: true });
const h = await start('tes j'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
rmSync(`${h.repo}.worktrees`, { recursive: true, force: true });
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, git = (args, cwd = h.repo) => execSync(`git ${args}`, { cwd, encoding: 'utf8' }).trim();
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, app = (dir) => readFileSync(`${dir}\\src\\app.js`, 'utf8'), where = `${id('where-name')}.textContent`, env = `${id('environment')}.innerText`;
const drop = async (n) => { await js(`(${h.mine}).querySelectorAll('li .act')[${n}].click()`); await h.item('Delete'); await until('dialog hapus', `!!document.querySelector('.dialog')`); const text = await js(`document.querySelector('.dialog').innerText`); await js(`document.querySelector('.dialog .danger-fill').click()`); await sleep(1800); return text; };
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'worktrees'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('siap', ready);
  ok('bawaannya di folder proyek', await js(`${where} === 'Local'`)); await click('#where'); await until('pilihannya', `/Local[^]*Worktree[^]*not copied/.test(document.querySelector('.menu')?.innerText)`); await h.shot('worktree-menu'); await h.item('Worktree'); await until('dipilih', `${where} === 'Worktree'`);
  await js(`document.querySelector('#mode button').click()`); await h.item('Smart'); await until('mode dipilih', `document.querySelector('#mode button').textContent === 'Smart'`);
  await send('WORK perbaiki @src/app.js'); await until('izin', `!!document.querySelector('.ask .primary')`, 40000); await js(h.allow); await until('selesai di salinan', `${idle} && (${last}).includes('Echo: WORK')`);
  const place = git('worktree list --porcelain').match(/worktree (.*worktrees.*)/)[1].replaceAll('/', '\\'); ok('salinannya di sebelah proyek', place.startsWith(`${h.repo}.worktrees\\work-perbaiki-src-app-js`));
  ok('hanya salinannya yang berubah', /a = 10/.test(app(place)) && /a = 1;/.test(app(h.repo)) && !existsSync(`${h.repo}\\src\\new.txt`)); ok('file yang disebut menunjuk ke salinan', (await js(last)).includes('worktrees/'));
  ok('pilihan dan pesannya ikut', await js(`document.querySelector('#mode button').textContent === 'Smart' && document.querySelectorAll('#scroll .user').length === 1 && ${id('where')}.disabled`)); await until('panel menyebut cabangnya', `/Worktree[^]*aio\\/work-perbaiki/.test(${env})`);
  await until('tetap di kelompok proyeknya, berikon cabang', `(${h.mine})?.querySelectorAll('li').length === 1 && !!(${h.mine}).querySelector('.apart')`); await h.shot('worktree');

  await click('#new'); await until('sesi biasa di proyek yang sama', `${ready} && ${where} === 'Local' && document.querySelectorAll('#scroll .user').length === 0 && ${id('folder-name')}.textContent === 'tes j'`); await send('WORK'); await until('izin kedua', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('selesai di proyek', `${idle} && (${last}).includes('Echo: WORK')`); ok('keduanya berdampingan', /a = 10/.test(app(h.repo)) && await js(`(${h.mine}).querySelectorAll('li').length === 2`));
  await js(`location.reload()`); await sleep(1000); await until('setelah dibuka ulang', `${ready} && (${h.mine})?.querySelectorAll('li .apart').length === 1`);

  const kept = await drop(await js(`[...(${h.mine}).querySelectorAll('li')].findIndex((x) => x.querySelector('.apart'))`)); ok('yang masih berisi kerja tidak dihapus', /has work that is nowhere else/.test(kept) && existsSync(`${place}\\src\\new.txt`));
  await click('#new'); await until('sesi baru', `${ready} && document.querySelectorAll('#scroll .user').length === 0`); await click('#where'); await h.item('Worktree'); await send('halo saja'); await until('worktree kedua', `${idle} && (${last}).includes('Echo: halo saja')`, 40000); const second = git('worktree list --porcelain').match(/worktree (.*halo-saja.*)/)[1];
  const gone = await drop(await js(`[...(${h.mine}).querySelectorAll('li')].findIndex((x) => x.querySelector('.apart'))`)); await until('tidak ada galat', `${id('banner')}.hidden`); ok('yang kosong ikut dihapus', /has no work left in it/.test(gone) && !existsSync(second) && !/halo-saja/.test(git('branch')));
  git(`worktree remove --force "${place}"`);
});
