// Code review: findings in the card and at the lines of the diff, fixed or dismissed one by one.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test review'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const card = `document.querySelector('.ask.review')`, panel = `document.querySelector('.changes')`, press = (box, label) => js(`[...document.querySelectorAll('${box} button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`), last = `[...document.querySelectorAll('#scroll .log > .agent')].at(-1)?.innerText`;
const old = Array.from({ length: 40 }, (_, i) => `let x${i} = ${i};`);
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('start'); await key('Enter'); await until('the session has content', `${idle} && ${h.text}.includes('start')`);
  await type('/code-review'); await key('Enter'); await key('Enter'); await until('without changes it is refused', `/There are no changes to review/.test(${id('banner')}.innerText)`);
  writeFileSync(`${h.repo}\\src\\app.js`, ['let a = 1;', 'let b = 4;', ...old].join('\n')); const count = await js(`document.querySelectorAll('.user').length`);
  await click('#toggle-side'); await until('Review button', `/Review/.test(${panel}?.querySelector('.git-actions')?.innerText)`); await press('.git-actions', 'Review'); await h.item('Review with Devin');
  await until('result card', `/Code review\\s*by Devin · 2 problems[^]*src\\/app\\.js[^]*b is off by one[^]*line 2[^]*Old line is wrong/.test(${card}?.innerText)`, 15000); ok('the main conversation did not grow', await js(`document.querySelectorAll('.user').length`) === count); await h.shot('review');
  await until('findings at their lines', `${panel}.querySelector('.diff .finding[data-id="0"]')?.previousElementSibling?.textContent.includes('let b = 4;')`); ok('their content is drawn', await js(`${panel}.querySelector('.finding strong + .about strong')?.textContent === '3'`));
  ok('the helper session is deleted', !Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).some((s) => s.seen) && await js(`JSON.parse(localStorage.getItem('helpers')).length === 0`));
  await press('.ask.review', 'Walk through'); await until('goes to the first finding', `document.activeElement?.dataset.id === '0'`); await click('.review-bar [title="Next finding"]'); await until('the next one', `document.activeElement?.dataset.id === '1'`); await h.shot('review-diff');
  await js(`document.activeElement.querySelector('button').click()`); await until('dismissed in both places', `!${panel}.querySelector('.finding[data-id="1"]') && /Dismissed/.test(${card}.querySelector('.dismissed').textContent) && /1 finding/.test(${panel}.querySelector('.review-bar').innerText)`);
  await press('.ask.review', 'Fix it'); await until('sent to the agent', `${idle} && /Devin reviewed your changes[^]*src\\/app\\.js[^]*line 2: b is off by one/.test(${last})`); await until('nothing is left', `!${panel}.querySelector('.finding') && ${panel}.querySelector('.review-bar').hidden && /Sent to be fixed/.test(${card}.textContent)`);
  writeFileSync(`${h.repo}\\src\\app.js`, '// CLEAN\nlet a = 1;\n'); await sleep(600); await type('/code-review devin'); await key('Enter'); await until('no findings', `/no problems found/.test(${card}?.innerText) && document.querySelectorAll('.ask.review').length === 1`, 15000);
});
