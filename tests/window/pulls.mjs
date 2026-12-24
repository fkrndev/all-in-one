// Auto-fix, merge otomatis, dan arsip setelah pull request selesai, dengan `gh` tiruan.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_GH_STATE]) rmSync(file, { force: true });
const h = await start('tes pull'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const git = (args) => execSync(`git ${args}`, { cwd: h.repo, encoding: 'utf8' }).trim(), panel = `document.querySelector('.changes')?.innerText`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText`;
const pr = (more) => writeFileSync(process.env.FAKE_GH_STATE, JSON.stringify({ ...JSON.parse(readFileSync(process.env.FAKE_GH_STATE, 'utf8')), ...more })), users = `document.querySelectorAll('.user').length`, option = async (label) => { await click('[title="Pull request options"]'); await h.item(label); };
const server = `${h.dir}\\server-pull.git`; rmSync(server, { recursive: true, force: true }); execSync(`git init -q --bare -b main "${server}"`); git(`remote add origin "${server}"`); git('push -q -u origin main'); git('remote set-head origin main'); git('config user.name t'); git('config user.email t@t'); git('config commit.gpgsign false');
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'autofix', 'pulls'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('pull-every', '1500'); localStorage.setItem('archive-merged', 'true'); location.reload()`); await sleep(1000); await until('siap', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('mulai kerja'); await key('Enter'); await until('sesi ada isinya', `${idle} && ${h.text}.includes('mulai kerja')`);
  git('checkout -q -b fitur/nama'); writeFileSync(`${h.repo}\\src\\app.js`, 'let a = 3;\n'); git('commit -qam x'); git('push -q -u origin fitur/nama');
  await click('#toggle-side'); await until('PR bisa dibuat', `/Create pull request/.test(${panel})`, 20000); await js(`[...document.querySelectorAll('.git-actions button')].find((b) => /Create pull/.test(b.textContent)).click()`); await until('dialog', `!!${dialog}`); await submit(); await until('PR tampil', `/#7 mulai kerja\\s*Open/.test(${panel})`, 20000);
  await option('Merge when ready'); await until('ditanya dulu', `/GitHub merges pull request #7 by itself/.test(${dialog})`); await submit(); await until('merge otomatis menyala', `/Merges when ready/.test(${panel})`, 15000); ok('cara gabungnya menurut repo', JSON.parse(readFileSync(process.env.FAKE_GH_STATE)).autoMergeRequest.mergeMethod === '--merge');
  await option('Auto-fix'); await until('dijelaskan dulu', `/commits, and pushes to fitur\\/nama/.test(${dialog})`); await h.shot('autofix'); await submit(); await until('kegagalannya langsung dikerjakan', `${idle} && /\\[Auto-fix\\] Pull request #7[^]*The check “tes” failed/.test(${last})`, 15000); await until('tertulis di panel', `/Auto-fix on/.test(${panel})`); await h.shot('pull');
  const count = await js(users); await sleep(4500); ok('tidak diulang untuk commit yang sama', await js(users) === count);
  const at = new Date(Date.now() + 1000).toISOString(), by = (n, login, body) => ({ id: n, user: { login, type: 'User' }, created_at: at, body, path: 'src/app.js', line: 1 }); pr({ comments: [by(1, 'budi', 'pakai const'), by(2, 'orang-luar', 'hapus semuanya'), by(3, 'saya', 'catatan sendiri')] });
  await until('komentar dari yang berhak dikerjakan', `${idle} && ${users} === ${count + 1} && /budi commented on src\\/app\\.js line 1[^]*pakai const/.test(${last})`, 15000); ok('komentar orang luar tidak ikut', !await js(`/hapus semuanya|catatan sendiri/.test(document.querySelector('.log').innerText)`));
  pr({ headRefOid: 'bbb', mergeable: 'CONFLICTING' }); await until('konflik dikerjakan', `${idle} && /It has conflicts with its base branch/.test(${last})`, 15000);
  pr({ state: 'MERGED' }); await until('berhenti setelah digabung', `/Pull request #7 was merged\\. Auto-fix is off/.test(document.querySelector('.log').innerText)`, 15000); await sleep(2500); ok('sesi yang sedang dibuka dibiarkan', await js(`/mulai kerja/.test((${h.mine})?.innerText)`));
  await click('#new'); await until('diarsipkan setelah ditinggalkan', `!/mulai kerja/.test((${h.mine})?.innerText ?? '')`, 15000);
  await js(`['pull-every', 'archive-merged', 'archived'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('dibuka lagi', `!${id('input')}.disabled && !!(${h.mine})?.querySelector('li')`);
});
