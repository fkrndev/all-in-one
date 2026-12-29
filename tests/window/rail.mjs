// The bar at the right edge: its order, Simplenote inside the window, ending a task with the right mouse button, and a call with a stand-in.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { start } from './lib.mjs';

const home = process.env.AIO_WHATSAPP_HOME, done = process.env.AIO_WHATSAPP_PRETEND;
if (!done || !home || !process.env.FAKE_DEVIN_STATE) throw Error('This test requires the local stand-ins.');
for (const file of [home, done, process.env.FAKE_DEVIN_STATE]) rmSync(file, { recursive: true, force: true });
mkdirSync(home, { recursive: true }); writeFileSync(`${home}\\linked`, '');
const site = createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<title>Notes of a test</title><body style="background:#fff"><h1>My notes</h1>'); }).listen(9336, '127.0.0.1');
process.env.AIO_NOTE_SITE = 'http://127.0.0.1:9336/';
const h = await start('test rail'), { until, js, id, click, cdp } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const order = `[...document.querySelectorAll('#rail > button')].map((b) => b.id).join()`, middle = (b) => js(`(() => { const r = document.querySelector('${b}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const mouse = (type, [x, y], more = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...more });
const views = async () => (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((x) => x.url.includes(':9336'));
const probe = () => spawn('ping', ['-n', '240', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
const sibling = probe(), ping = probe(), ended = new Promise((r) => ping.on('exit', () => r(true)));
await h.run(async () => {
  await js(`localStorage.removeItem('rail-order'); location.reload()`); await sleep(1000); await until('all icons', `!${id('rail-whatsapp')}?.hidden`, 20000);
  ok('WhatsApp first, then Simplenote', await js(order) === 'rail-whatsapp,open-note,open-mindmap,open-slides,open-machine,open-assist', await js(order)); await h.shot('rail');
  ok('each sidebar app has a visible icon', await js(`[...document.querySelectorAll('#rail > button')].every(b => b.querySelector('svg')?.getBoundingClientRect().width > 0)`));
  await click('#open-machine'); await until('Task manager has the active mark', `${id('open-machine')}.ariaPressed === 'true' && getComputedStyle(${id('open-machine')}, '::before').content !== 'none'`);
  await click('#close-page'); await until('mark cleared', `${id('open-machine')}.ariaPressed === 'false'`);
  const from = await middle('#open-assist'), to = await middle('#rail-whatsapp');
  await mouse('mousePressed', from); await mouse('mouseMoved', [from[0], from[1] - 10], { buttons: 1 }); await mouse('mouseMoved', [to[0], to[1] - 14], { buttons: 1 }); await mouse('mouseReleased', [to[0], to[1] - 14]); await sleep(300);
  ok('dragged to the top', await js(order) === 'open-assist,rail-whatsapp,open-note,open-mindmap,open-slides,open-machine', await js(order)); ok('which opened nothing', await js(`!document.querySelector('.assist-page')`));
  await js('location.reload()'); await sleep(1000); await until('back', `!${id('rail-whatsapp')}?.hidden`, 20000); ok('the order is kept', (await js(order)).startsWith('open-assist'));

  await click('#open-note'); await until('its page', `!!document.querySelector('.page.simplenote')`); for (let i = 0; i < 60 && !(await views()).length; i++) await sleep(250);
  const [view] = await views(); ok('the site is inside the window', view, JSON.stringify(view)); await until('session loaded behind Simplenote', "!!document.querySelector('#options .model') && !!document.querySelector('.note-slot')", 20000); await h.shot('rail-note');
  const say = async (expression) => { const ws = new WebSocket(view.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; }); const answer = new Promise((r) => { ws.onmessage = (m) => r(JSON.parse(m.data).result?.result?.value); }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); const value = await answer; ws.close(); return value; };
  const wide = await js(`Math.round(document.querySelector('.note-slot').getBoundingClientRect().width * ${await js(`Number(localStorage.getItem('zoom') ?? 0.8)`)})`), own = await say('innerWidth'); ok('it fills its place', Math.abs(wide - own) < 4, `${wide} ${own}`);
  ok('it cannot use the app', /not allowed|undefined|denied|refused/i.test(await say(`(async () => { try { return String(await window.__TAURI_INTERNALS__.invoke('whatsapp_state')); } catch (e) { return String(e); } })()`)));
  await click('#close-page'); await until('left again', `!document.querySelector('.page.simplenote')`);

  await click('#open-machine'); await until('processes', `document.querySelectorAll('.machine-list tbody tr').length > 10`, 20000); await until('programs have their icons', `document.querySelectorAll('.machine-icon img').length > 5`, 20000); await h.shot('rail-machine');
  await js(`(() => { const x = document.querySelector('.machine-head input'); x.value = '${ping.pid}'; x.oninput(); })()`); await until('only one program', `document.querySelectorAll('.machine-list tbody tr').length === 1`, 8000);
  const spot = await middle('.machine-list tbody tr'); await mouse('mousePressed', spot, { button: 'right' }); await mouse('mouseReleased', spot, { button: 'right' }); await until('a menu', `/End task[^]*Open file location/.test(document.querySelector('.menu')?.innerText)`); await h.shot('rail-end'); await h.item('End task'); ok('the task is ended', await Promise.race([ended, sleep(8000)])); ok('same program with another PID is still running', sibling.exitCode === null); sibling.kill(); await click('#close-page');

  const bar = `(document.querySelector('#call-bar').innerText)`, press = (title) => js(`document.querySelector('#call-bar button[title="${title}"]').click()`), ring = () => js(`window.__TAURI__.core.invoke('whatsapp_line', { what: 'pretend_ring', chat: '6281@s.whatsapp.net', on: null }).then(() => 1)`);
  await ring(); await until('a call can be answered or declined', `/Voice call[^]*Decline[^]*Answer/.test(${bar})`); await h.shot('rail-call'); await press('Answer'); await until('it is on', `/0:0\\d/.test(${bar}) && /Hang up/.test(${bar})`); await press('Volume of both voices'); await until('both voices can be made louder', `document.querySelector('#line-volume').matches(':popover-open') && /Their voice[^]*100%[^]*Your voice/.test(document.querySelector('#line-volume').innerText)`); await js(`(() => { const i = document.querySelector('#line-volume input'); i.value = 180; i.oninput(); i.onchange(); })()`); ok('and it is kept', await js(`JSON.parse(localStorage.getItem('call-volume')).theirs === 180 && /180%/.test(document.querySelector('#line-volume').innerText)`)); await h.shot('rail-volume'); await js(`document.querySelector('#line-volume').hidePopover(); localStorage.removeItem('call-volume')`); await press('Mute your microphone'); await until('muted', `document.querySelector('.line-mute').ariaPressed === 'true'`);
  await press('Turn your microphone on');
  const microphone = (connected) => js("window.__TAURI__.event.emit('whatsapp', { news: 'line-sound', microphone: " + connected + " })");
  await microphone(false);
  await until('the call continues without a microphone', bar + ".includes('No microphone') && " + bar + ".includes('Hang up')");
  await microphone(true);
  await until('the microphone is back on the same call', "!" + bar + ".includes('No microphone') && " + bar + ".includes('Hang up')");
  await press('Hang up'); await until('over', `/Call ended/.test(${bar})`); await ring(); await until('rings again', `/Answer/.test(${bar})`); await press('Decline'); await until('declined', `/Declined/.test(${bar})`); await until('and gone', `document.querySelector('#call-bar').hidden`, 9000);
  await js("window.__TAURI__.core.invoke('whatsapp_line', { what: 'call', chat: '6281@s.whatsapp.net', on: null }).then(() => 1)");
  await until('outgoing call starts', bar + ".includes('Calling') && " + bar + ".includes('Hang up')");
  await press('Hang up'); await until('outgoing call ended', bar + ".includes('Call ended')");
  await js(`localStorage.removeItem('rail-order')`);
}).finally(() => { site.close(); ping.kill(); sibling.kill(); });
