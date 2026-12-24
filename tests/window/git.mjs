// Panel perubahan: komentar per baris, commit pilihan, push ke server lokal, dan pull request tiruan.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_GH_STATE]) rmSync(file, { force: true });
const h = await start('tes g'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const git = (args) => execSync(`git ${args}`, { cwd: h.repo, encoding: 'utf8' }).trim(), panel = `document.querySelector('.changes')?.innerText`, dialog = `document.querySelector('.dialog')`;
const press = (box, label) => js(`[...document.querySelectorAll('${box} button')].findLast((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`), fill = (sel, text) => js(`(()=>{const x=document.querySelector(${JSON.stringify(sel)});x.value=${JSON.stringify(text)}})()`);
const server = `${h.dir}\\server.git`; rmSync(server, { recursive: true, force: true }); execSync(`git init -q --bare -b main "${server}"`); git(`remote add origin "${server}"`); git('push -q -u origin main'); git('remote set-head origin main'); git('config user.name t'); git('config user.email t@t'); git('config commit.gpgsign false');
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('siap', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('mulai kerja'); await key('Enter'); await until('sesi ada isinya', `${idle} && ${h.text}.includes('mulai kerja')`);
  writeFileSync(`${h.repo}\\src\\app.js`, 'let a = 1;\nlet total = 2;\n'); writeFileSync(`${h.repo}\\src\\lain.txt`, 'jangan ikut\n');
  await click('#toggle-side'); await until('panel perubahan', `/Changes on main[^]*Commit…[^]*src\\/app\\.js[^]*src\\/lain\\.txt/.test(${panel})`);
  await js(`[...document.querySelectorAll('.change > summary')].find((x) => /app\\.js/.test(x.textContent)).click()`); await until('diff', `!!document.querySelector('.diff .add .add-comment')`);
  await js(`document.querySelector('.diff .add .add-comment').click()`); await until('kotak komentar', `document.activeElement.matches('.comment-box textarea')`); await fill('.comment-box textarea', 'pakai nama yang lebih jelas');
  writeFileSync(`${h.repo}\\src\\lain.txt`, 'berubah saat menulis\n'); await js(`dispatchEvent(new Event('x'))`); await sleep(600); ok('tulisan tidak hilang saat file berubah', await js(`document.querySelector('.comment-box textarea')?.value === 'pakai nama yang lebih jelas'`));
  await press('.comment-box', 'Comment'); await until('komentar menempel di barisnya', `document.querySelector('.line-comment')?.textContent === 'pakai nama yang lebih jelas' && /1 comment/.test(document.querySelector('.review-bar').innerText)`); await h.shot('komentar');
  await press('.review-bar', 'Send to Devin'); await until('agent menerimanya lengkap', `${idle} && /review comments[^]*src\\/app\\.js[^]*line 2: [^]*let total = 2;[^]*pakai nama yang lebih jelas/.test([...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText)`); ok('bilahnya kosong lagi', await js(`document.querySelector('.review-bar').hidden`));

  await press('.git-actions', 'Commit'); await until('dialog commit', `/src\\/app\\.js[^]*src\\/lain\\.txt[^]*New branch/.test(${dialog}?.innerText) && ${dialog}.querySelector('textarea').value === 'mulai kerja'`); await h.shot('commit');
  await fill('.dialog textarea', 'Ganti nama variabel'); await fill('.dialog input[aria-label="New branch"]', 'fitur/nama'); await js(`[...document.querySelectorAll('.pick-files label')].find((x) => /lain/.test(x.textContent)).querySelector('input').click()`); await js(`document.querySelector('.dialog [type=submit]').click()`);
  await until('ter-commit di cabang baru', `/Changes on fitur\\/nama/.test(${panel}) && !/app\\.js/.test(${panel}) && /lain\\.txt/.test(${panel}) && /Push branch/.test(${panel})`); ok('hanya file yang dipilih', git('show --name-only --format=%s HEAD') === 'Ganti nama variabel\n\nsrc/app.js' && git('log main --oneline').split('\n').length === 1);
  await press('.git-actions', 'Push branch'); await until('ter-push, PR ditawarkan', `/Create pull request/.test(${panel}) && !/Push branch/.test(${panel})`, 20000); ok('sampai di server', git('ls-remote origin fitur/nama').length > 40);
  await press('.git-actions', 'Create pull request'); await until('dialog PR', `/fitur\\/nama → main/.test(${dialog}?.innerText)`); await fill('.dialog textarea', 'Karena "total" lebih jelas.\nBaris dua.'); await js(`document.querySelector('.dialog [type=submit]').click()`);
  await until('PR dan pemeriksaannya', `/#7 mulai kerja\\s*Open[^]*Checks: 1 failed, 1 passed[^]*Fix with Devin/.test(${panel}) && !/Create pull request/.test(${panel})`, 20000); await h.shot('pr'); ok('isinya utuh', JSON.parse(readFileSync(process.env.FAKE_GH_STATE)).body === 'Karena "total" lebih jelas.\nBaris dua.');
  await press('.pull', 'Fix with Devin'); await until('agent diminta memperbaiki', `${idle} && /checks failed on pull request #7[^]*tes: https/.test([...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText)`);
  writeFileSync(`${h.repo}\\.git\\hooks\\pre-commit`, '#!/bin/sh\necho "lint gagal: titik koma"\nexit 1\n'); await press('.git-actions', 'Commit'); await until('dialog lagi', `!!${dialog}`); await js(`document.querySelector('.dialog [type=submit]').click()`); await until('alasan dari hook ditampilkan', `/lint gagal: titik koma/.test(${id('banner')}.innerText)`);
});
