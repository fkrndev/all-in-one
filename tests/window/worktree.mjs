// Two sessions in the same project without fighting over files: one of them works in a worktree.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_GH_STATE]) rmSync(file, { force: true });
const h = await start('tes j'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
rmSync(`${h.repo}.worktrees`, { recursive: true, force: true });
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const send = async (t) => { await type(t); await key('Enter'); }, last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText ?? ''`, git = (args, cwd = h.repo) => execSync(`git ${args}`, { cwd, encoding: 'utf8' }).trim();
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, app = (dir) => readFileSync(`${dir}\\src\\app.js`, 'utf8'), where = `${id('where-name')}.textContent`, env = `${id('environment')}.innerText`;
const drop = async (n) => { await js(`(${h.mine}).querySelectorAll('li .act')[${n}].click()`); await h.item('Delete'); await until('delete dialog', `!!document.querySelector('.dialog')`); const text = await js(`document.querySelector('.dialog').innerText`); await js(`document.querySelector('.dialog .danger-fill').click()`); await sleep(1800); return text; };
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'worktrees'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', ready);
  ok('in the project folder by default', await js(`${where} === 'Local'`)); await click('#where'); await until('its choices', `/Local[^]*Worktree[^]*not copied/.test(document.querySelector('.menu')?.innerText)`); await h.shot('worktree-menu'); await h.item('Worktree'); await until('chosen', `${where} === 'Worktree'`);
  await js(`document.querySelector('#mode button').click()`); await h.item('Smart'); await until('mode chosen', `document.querySelector('#mode button').textContent === 'Smart'`);
  await send('WORK perbaiki @src/app.js'); await until('permission', `!!document.querySelector('.ask .primary')`, 40000); await js(h.allow); await until('finished in the copy', `${idle} && (${last}).includes('Echo: WORK')`);
  const place = git('worktree list --porcelain').match(/worktree (.*worktrees.*)/)[1].replaceAll('/', '\\'); ok('the copy is next to the project', place.startsWith(`${h.repo}.worktrees\\work-perbaiki-src-app-js`));
  ok('only the copy changed', /a = 10/.test(app(place)) && /a = 1;/.test(app(h.repo)) && !existsSync(`${h.repo}\\src\\new.txt`)); ok('a file that was mentioned points into the copy', (await js(last)).includes('worktrees/'));
  ok('the choices and the message came along', await js(`document.querySelector('#mode button').textContent === 'Smart' && document.querySelectorAll('#scroll .user').length === 1 && ${id('where')}.disabled`)); await until('the panel names the branch', `/Worktree[^]*aio\\/work-perbaiki/.test(${env})`);
  await until('stays with its project, with a branch icon', `(${h.mine})?.querySelectorAll('li').length === 1 && !!(${h.mine}).querySelector('.apart')`); await h.shot('worktree');

  await click('#new'); await until('an ordinary session in the same project', `${ready} && ${where} === 'Local' && document.querySelectorAll('#scroll .user').length === 0 && ${id('folder-name')}.textContent === 'tes j'`); await send('WORK'); await until('second permission', `!!document.querySelector('.ask .primary')`); await js(h.allow); await until('finished in the project', `${idle} && (${last}).includes('Echo: WORK')`); ok('both side by side', /a = 10/.test(app(h.repo)) && await js(`(${h.mine}).querySelectorAll('li').length === 2`));
  await js(`location.reload()`); await sleep(1000); await until('after opening again', `${ready} && (${h.mine})?.querySelectorAll('li .apart').length === 1`);

  const kept = await drop(await js(`[...(${h.mine}).querySelectorAll('li')].findIndex((x) => x.querySelector('.apart'))`)); ok('one that still holds work is not deleted', /has work that is nowhere else/.test(kept) && existsSync(`${place}\\src\\new.txt`));
  await click('#new'); await until('new session', `${ready} && document.querySelectorAll('#scroll .user').length === 0`); await click('#where'); await h.item('Worktree'); await send('halo saja'); await until('second worktree', `${idle} && (${last}).includes('Echo: halo saja')`, 40000); const second = git('worktree list --porcelain').match(/worktree (.*halo-saja.*)/)[1];
  const gone = await drop(await js(`[...(${h.mine}).querySelectorAll('li')].findIndex((x) => x.querySelector('.apart'))`)); await until('no errors', `${id('banner')}.hidden`); ok('an empty one is deleted too', /has no work left in it/.test(gone) && !existsSync(second) && !/halo-saja/.test(git('branch')));
  git(`worktree remove --force "${place}"`);
});
