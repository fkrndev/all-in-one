// The call assistant: getting ready with a CV, a window of its own with suggestions, and being left out of screen sharing.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

const notes = `${process.argv[3]}\\chrome-assist.log`; process.env.FAKE_CHROME_LOG = notes;
for (const file of [notes, process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test assist'), { until, js, id, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const call = (name, args) => js(`window.__TAURI__.core.invoke('${name}', ${JSON.stringify(args)}).then((x) => JSON.stringify(x), (e) => 'error ' + e)`), page = `(document.querySelector('.assist-page')?.innerText ?? '')`, press = (label) => js(`[...document.querySelectorAll('.assist-page button')].find((b) => b.textContent === '${label}').click()`);
async function panel() {
  let t; for (let i = 0; i < 80 && !t; i++) { t = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((x) => x.type === 'page' && x.url.startsWith('about:blank#panel-')); if (!t) await sleep(100); }
  if (!t) throw new Error('FAILED: there is no window');
  const ws = new WebSocket(t.webSocketDebuggerUrl), wait = new Map(); let n = 0; await new Promise((r) => { ws.onopen = r; });
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); wait.get(m.id)?.(m.result); };
  const cdp = (method, params = {}) => new Promise((r) => { wait.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); }), run = async (expression) => (await cdp('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  return { js: run, press: (label) => run(`[...document.querySelectorAll('button')].find((b) => b.textContent === '${label}').click()`), async until(name, expression) { for (let i = 0; i < 150; i++) { if (await run(expression)) return console.log('OK  ', name); await sleep(100); } throw new Error(`FAILED: ${name}\n${await run('document.body.innerText')}`); }, async shot(name) { const { data } = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${h.dir}\\${name}.png`, Buffer.from(data, 'base64')); } };
}
await h.run(async () => {
  await js(`['panel', 'saved', 'agent', 'only', 'assist', 'hide-from-sharing'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  writeFileSync(`${h.dir}\\cv.txt`, 'Jane Doe\nFive years of React and TypeScript.'); ok('a CV is read', /Five years of React/.test(await call('document_text', { path: `${h.dir}\\cv.txt` }))); ok('other files are not', /^error Choose a PDF/.test(await call('document_text', { path: `${h.repo}\\src\\app.js` })));
  await click('#open-assist'); await until('the page', `/About you[^]*Languages[^]*Who helps you[^]*Sharing your screen/.test(${page})`); ok('warns without a CV', await js(`/Without a CV/.test(${page})`));
  await js(`(() => { const t = document.querySelector('[aria-label="Your CV"]'); t.value = 'Five years of React and TypeScript.'; t.oninput(); })()`); ok('kept for the next call', await js(`/Five years/.test(localStorage.getItem('assist')) && !/Without a CV/.test(${page})`)); await h.shot('assist-page');
  await js(`document.querySelector('.assist-page .switch').click()`); await until('left out of screen sharing', `/Hidden: others see/.test(${page})`); ok('Windows confirms it', await call('hide_from_sharing', { on: true }) === 'true');
  await press('Start'); const w = await panel(); await w.until('suggests what to say, with its meaning', `/Rilis hari Kamis\\?[^]*Thursday works well for me[^]*Kamis cocok/.test(document.querySelector('.assist-now').innerText)`); ok('who said what', await w.js(`/Them[^]*release day Thursday[^]*You[^]*me prepare notes/.test(document.querySelector('.assist-heard').innerText)`)); await w.until('shows how loud each side is', `document.querySelector('.ear.others.loud .bars i').offsetHeight > 4 && !document.querySelector('.ear.me.loud')`); await sleep(300); await w.shot('assist-live');
  const cards = (n) => `document.querySelectorAll('.assist-older details').length === ${n} && /Listening/.test(document.querySelector('.assist-top').innerText)`; writeFileSync(`${notes}.next`, 'okay great'); await sleep(2500); ok('a nod gets no answer', await w.js(cards(0)));
  writeFileSync(`${notes}.next`, 'why'); await w.until('a short question is answered by itself', cards(1)); ok('soon after the last word', (() => { const t = readFileSync(notes, 'utf8'); return /said why/.test(t); })());
  ok('its window is left out as well', await call('hide_from_sharing', { on: true }) === 'true'); ok('no sound from the app meanwhile', await js(`!document.querySelector('#sessions')?.innerText.includes('live conversation')`));
  await w.press('Shorter'); await w.until('another wording', `/Thursday is fine/.test(document.querySelector('.speak').innerText) && /Rilis/.test(document.querySelector('.assist-older').innerText) && /Listening/.test(document.querySelector('.assist-top').innerText)`);
  await w.js(`(() => { const i = document.querySelector('.assist-foot input'); i.value = 'my rate?'; document.querySelector('.assist-foot').requestSubmit(); })()`); await w.until('asked by hand', `document.querySelectorAll('.assist-older details').length === 3`);
  await w.js(`document.querySelector('.assist-top [aria-pressed]').click()`); await w.until('can be shown again', `document.querySelector('.assist-top [aria-pressed]').ariaPressed === 'false'`); ok('kept', await js(`localStorage.getItem('hide-from-sharing') === 'false'`));
  await w.press('Stop'); await w.until('finished, with its transcript', `/Finished/.test(document.querySelector('.assist-top').innerText) && /Show the transcript/.test(document.body.innerText)`); for (let i = 0; i < 40 && !/finished/.test(readFileSync(notes, 'utf8')); i++) await sleep(100); ok('nothing listens anymore', /finished/.test(readFileSync(notes, 'utf8')));
  await until('its hidden conversation is gone', `JSON.parse(localStorage.getItem('helpers') ?? '[]').length === 0`, 15000);
  const file = (await w.js(`0`), (await import('node:fs')).readdirSync(`${process.env.LOCALAPPDATA}\\local.duet.app\\transcripts`).sort().at(-1)); await call('delete_transcript', { name: file.replace(/\.md$/, '') });
  await w.press('Close'); await until('closed', `!!document.querySelector('.assist-page')`); const kept = JSON.parse(await call('hide_from_sharing', { on: false })); ok('visible', kept === false);
  await js(`['assist', 'hide-from-sharing'].forEach((k) => localStorage.removeItem(k))`);
});
