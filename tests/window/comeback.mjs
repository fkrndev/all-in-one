// The app closes in the middle of a turn and goes on when it opens again. Also drafts put aside, sessions that sleep, and pasted keys.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';
import { launch } from './cdp.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test comeback'), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const { id, idle } = h, input = id('input'), ready = `!${input}.disabled && !!document.querySelector('#options .model')`, log = `(document.querySelector('#scroll .log')?.innerText ?? '')`;
const kept = `JSON.parse(localStorage.getItem('open-turns') ?? '[]')`, titles = `[...document.querySelectorAll('#sessions li')].map((x) => x.innerText).join('|')`;
await h.run(async () => {
  await h.js(`['panel', 'saved', 'only', 'stash', 'snoozed', 'open-turns'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await h.until('ready', ready);
  const press = async (key, code, modifiers, virtual) => { const k = { key, code, modifiers, windowsVirtualKeyCode: virtual }; await h.cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...k }); await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); }, save = () => press('s', 'KeyS', 2, 83);

  // Drafts
  await h.type('first draft'); await save(); ok('the draft is put aside', await h.js(`${input}.value === '' && !${id('stashed')}.hidden`)); await save(); ok('and comes back', await h.js(`${input}.value === 'first draft' && ${id('stashed')}.hidden`));
  await save(); await h.type('second draft'); await save(); await save(); await h.until('several are listed', `document.querySelectorAll('.menu button').length === 3`); await h.shot('stash'); await h.item('first draft'); ok('the chosen one comes back', await h.js(`${input}.value === 'first draft' && JSON.parse(localStorage.getItem('stash')).length === 1`));
  await h.js(`${input}.value = ''; ${input}.dispatchEvent(new Event('input')); localStorage.removeItem('stash')`);

  // Pasted keys
  const key = `ghp_${'a1'.repeat(18)}`, paste = (text) => h.js(`(() => { ${input}.focus(); const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); ${input}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await paste(`Use this one:\n${key}`); await h.until('asks where the key goes', `!!document.querySelector('.pasted-key')`); await h.shot('pasted-key'); ok('it is not shown in full', await h.js(`!document.querySelector('.dialog').innerHTML.includes('${key}')`));
  await h.js(`document.querySelector('.dialog .primary').click()`); await h.until('only the name is in the message', `/Use this one:[^]*\`GITHUB_TOKEN\` is set in \`.env\`/.test(${input}.value) && !${input}.value.includes('ghp_')`);
  ok('the key is in the file, and Git ignores it', readFileSync(`${h.repo}\\.env`, 'utf8').includes(key) && existsSync(`${h.repo}\\.gitignore`)); await h.js(`${input}.value = ''; ${input}.dispatchEvent(new Event('input'))`);

  // Snooze
  await h.type('sleepy one'); await h.key('Enter'); await h.until('answered', `${idle} && /Echo/.test(${log})`); await h.js(`[...document.querySelectorAll('#sessions li')].find((x) => /sleepy one/.test(x.innerText)).querySelector('.act').click()`);
  await h.js(`[...document.querySelectorAll('.menu button')].find((b) => /^Snooze/.test(b.textContent.trim())).click()`); await h.until('the choices', `[...document.querySelectorAll('.menu button')].some((b) => /Until I wake it/.test(b.textContent))`); await h.shot('snooze'); await h.item('1 hour');
  await h.until('out of the list', `/Snoozed/.test(${id('sessions')}.innerText) && !/sleepy one/.test(${titles})`); await h.js(`(() => { const k = JSON.parse(localStorage.getItem('snoozed')); for (const m in k) k[m] = Date.now() - 1; localStorage.setItem('snoozed', JSON.stringify(k)); })()`);
  await h.until('back when its time comes', `/sleepy one/.test(${titles}) && !/Snoozed/.test(${id('sessions')}.innerText)`, 25000);

  // Restart
  await h.js(`${id('new')}.click()`); await sleep(500); await h.until('a new one', ready); await h.type('SLOW work'); await h.key('Enter'); await h.until('works', `${kept}.some((x) => x.busy)`); await h.until('the agent has it', `!${kept}.some((x) => x.unsent)`); await h.type('and then this'); await h.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', modifiers: 2, windowsVirtualKeyCode: 13 }); await h.until('one waits', `${kept}.some((x) => x.queue[0] === 'and then this')`);
  await h.close(); await sleep(1500); let again = await launch(process.argv[2], h.repo, h.dir); process.on('exit', () => { try { process.kill(again.pid); } catch { /* closed already */ } });
  await again.until('goes on by itself', `[...document.querySelectorAll('#sessions li')].some((x) => /SLOW work/.test(x.innerText)) && (${kept}.some((x) => x.chain === 1) || document.querySelectorAll('#sessions .dot.unread').length > 0)`, 40000);
  await again.js(`[...document.querySelectorAll('#sessions li')].find((x) => /SLOW work/.test(x.innerText)).querySelector('.open').click()`); await again.until('says so, then sends what waited', `/The app was closed\\. Continuing/.test(${log}) && /Echo: and then this/.test(${log}) && ${idle}`, 40000); await again.shot('comeback');
  ok('nothing is left to go on with', await again.js(`${kept}.length === 0`)); await again.js(`localStorage.removeItem('agent')`);
  // Closed before the agent has the message: neither it nor the new session may get lost.
  await again.js(`localStorage.setItem('agent', '"devin"'); ${id('new')}.click()`); await again.until('one more', `${ready} && ${id('title')}.textContent === 'New session'`); await again.js(`(() => { const i = ${input}; i.value = 'SLOW early'; i.dispatchEvent(new Event('input')); ${id('send')}.click(); })()`);
  await again.until('on its way', `${kept}.some((x) => x.unsent === 'SLOW early')`, 5000); const lost = await again.js(`JSON.stringify(${kept}.map((x) => ({ ...x, mark: 'never-stored' })))`); await again.close(); await sleep(1500); again = await launch(process.argv[2], h.repo, h.dir);
  await again.until('open once more', ready, 30000); console.log('     kept:', lost); await again.until('it is sent now', `[...document.querySelectorAll('#sessions li')].some((x) => /SLOW early/.test(x.innerText))`, 30000); await again.js(`localStorage.removeItem('agent')`);
  // The first window is gone, so the usual cleaning up does not apply.
  const bad = again.errors; await again.close(); console.log('error console:', bad); process.exit(bad.length);
});
