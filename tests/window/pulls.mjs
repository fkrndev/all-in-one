// Auto-fix, automatic merging, and archiving once the pull request is done, with a stand-in for `gh`.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_GH_STATE]) rmSync(file, { force: true });
const h = await start('test pull'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const git = (args) => execSync(`git ${args}`, { cwd: h.repo, encoding: 'utf8' }).trim(), panel = `document.querySelector('.changes')?.innerText`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText`;
const pr = (more) => writeFileSync(process.env.FAKE_GH_STATE, JSON.stringify({ ...JSON.parse(readFileSync(process.env.FAKE_GH_STATE, 'utf8')), ...more })), users = `document.querySelectorAll('.user').length`, option = async (label) => { await click('[title="Pull request options"]'); await h.item(label); };
const server = `${h.dir}\\server-pull.git`; rmSync(server, { recursive: true, force: true }); execSync(`git init -q --bare -b main "${server}"`); git(`remote add origin "${server}"`); git('push -q -u origin main'); git('remote set-head origin main'); git('config user.name t'); git('config user.email t@t'); git('config commit.gpgsign false');
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'autofix', 'pulls'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('pull-every', '1500'); localStorage.setItem('archive-merged', 'true'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('start work'); await key('Enter'); await until('the session has content', `${idle} && ${h.text}.includes('start work')`);
  git('checkout -q -b feature/name'); writeFileSync(`${h.repo}\\src\\app.js`, 'let a = 3;\n'); git('commit -qam x'); git('push -q -u origin feature/name');
  await click('#toggle-side'); await until('a pull request can be made', `/Create pull request/.test(${panel})`, 20000); await js(`[...document.querySelectorAll('.git-actions button')].find((b) => /Create pull/.test(b.textContent)).click()`); await until('the dialog', `!!${dialog}`); await submit(); await until('the pull request shows', `/#7 start work\\s*Open/.test(${panel})`, 20000);
  await option('Merge when ready'); await until('asked first', `/GitHub merges pull request #7 by itself/.test(${dialog})`); await submit(); await until('automatic merging is on', `/Merges when ready/.test(${panel})`, 15000); ok('merged the way the repository allows', JSON.parse(readFileSync(process.env.FAKE_GH_STATE)).autoMergeRequest.mergeMethod === '--merge');
  await option('Auto-fix'); await until('explained first', `/commits, and pushes to feature\\/name/.test(${dialog})`); await h.shot('autofix'); await submit(); await until('the failure is dealt with at once', `${idle} && /\\[Auto-fix\\] Pull request #7[^]*The check “test” failed/.test(${last})`, 15000); await until('written in the panel', `/Auto-fix on/.test(${panel})`); await h.shot('pull');
  const count = await js(users); await sleep(4500); ok('not repeated for the same commit', await js(users) === count);
  const at = new Date(Date.now() + 1000).toISOString(), by = (n, login, body) => ({ id: n, user: { login, type: 'User' }, created_at: at, body, path: 'src/app.js', line: 1 }); pr({ comments: [by(1, 'alex', 'use const'), by(2, 'people-outside', 'gone all'), by(3, 'me', 'note own')] });
  await until('a comment from someone entitled is dealt with', `${idle} && ${users} === ${count + 1} && /alex commented on src\\/app\\.js line 1[^]*use const/.test(${last})`, 15000); ok('an outsider\'s comment is not included', !await js(`/gone all|note own/.test(document.querySelector('.log').innerText)`));
  pr({ headRefOid: 'bbb', mergeable: 'CONFLICTING' }); await until('the conflict is dealt with', `${idle} && /It has conflicts with its base branch/.test(${last})`, 15000);
  pr({ state: 'MERGED' }); await until('stops after merging', `/Pull request #7 was merged\\. Auto-fix is off/.test(document.querySelector('.log').innerText)`, 15000); await sleep(2500); ok('the open session is left alone', await js(`/start work/.test((${h.mine})?.innerText)`));
  await click('#new'); await until('archived once it was left', `!/start work/.test((${h.mine})?.innerText ?? '')`, 15000);
  await js(`['pull-every', 'archive-merged', 'archived'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('open again', `!${id('input')}.disabled && !!(${h.mine})?.querySelector('li')`);
});
