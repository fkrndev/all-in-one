// The browser preview: the real Edge without a window, used by the user in the panel and by an agent through the real MCP server.
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const page = `<!doctype html><title>Uji</title><body style="margin:0;font:20px sans-serif;background:#cfe8ff"><h1>Halo dunia</h1><p>Teks biasa</p>
<button id=b style="position:absolute;left:100px;top:150px;width:200px;height:60px" onclick="this.textContent='Diklik '+(++n)">Tekan aku</button><label style="position:absolute;top:240px">Nama <input id=i onchange="document.title=this.value" onkeydown="if(event.key==='Enter')o.textContent='Kirim: '+this.value"></label><input type=password value=rahasia style="position:absolute;top:290px">
<select id=s style="position:absolute;top:330px"><option>Merah<option>Biru</select><p id=o style="position:absolute;top:360px"></p><a href="/dua" target=_blank style="position:absolute;top:420px">Halaman dua</a><script>let n=0;console.log('start');setTimeout(()=>{throw new Error('broken on purpose')},50)</script>`;
const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(q.url === '/dua' ? '<title>Dua</title><h1>Ini halaman dua</h1>' : page); }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
const h = await start('tes b'), { until, js, id, key, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, img = `document.querySelector('.preview .stage img')`;
let child;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'agent-preview'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('Claude\'s session', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  const dir = `${process.env.LOCALAPPDATA}\\local.duet.app\\servers`, config = readdirSync(dir).map((f) => `${dir}\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).map((f) => JSON.parse(readFileSync(f, 'utf8')).mcpServers.preview).find((x) => x?.env.AIO_RELAY_FOLDER === h.repo); ok('the server comes with the session', Boolean(config));
  child = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, windowsHide: true }); let b = '', n = 0; const wait = new Map();
  child.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); wait.get(m.id)?.(m.result ?? m.error); } });
  const ask = (method, params) => new Promise((r) => { wait.set(++n, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); }), use = async (name, args = {}) => { const r = await ask('tools/call', { name, arguments: args }); return { ...r, text: r.content?.map((c) => c.text ?? `[${c.type}]`).join(' ') ?? JSON.stringify(r) }; };
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {} }); ok('its tools are listed', (await ask('tools/list', {})).tools.length === 10);
  ok('no page yet: told so', /Use open_page first/.test((await use('screenshot')).text));

  const opened = await use('open_page', { url: `localhost:${port}` }); ok('the agent opens a page', /Opened/.test(opened.text) && /1 console error/.test(opened.text)); await until('the user sees the same page', `${img}?.naturalWidth > 100 && document.querySelector('.page-bar input').value === 'http://localhost:${port}/' && document.querySelector('.page-errors').textContent === '1 error'`); await sleep(400); await h.shot('pratinjau');
  const read = (await use('read_page')).text, ref = (label) => read.match(new RegExp(`\\[(e\\d+)\\][^\\n]*${label}`))[1]; ok('the page is read with references', /# Halo dunia/.test(read) && /Teks biasa/.test(read) && /button "Tekan aku"/.test(read)); ok('the password is not included', !/rahasia/.test(read) && /password[^\n]*\(hidden\)/.test(read));
  ok('the agent clicks', /Clicked “Tekan aku”/.test((await use('click', { ref: ref('Tekan aku') })).text) && /Diklik 1/.test((await use('read_page')).text));
  await use('type_text', { ref: ref('"Nama"'), text: 'Budi é 日本', submit: true }); ok('the agent types and submits', /Kirim: Budi é 日本/.test((await use('read_page')).text)); await use('type_text', { ref: ref('select'), text: 'Biru' }); ok('the agent chooses from a list', /select[^\n]*value="Biru"/.test((await use('read_page')).text));
  ok('the console is read', /\[log\] mulai[^]*rusak sengaja/.test((await use('console')).text)); const shot = await use('screenshot'); ok('a picture for the agent', shot.content[0].mimeType === 'image/jpeg' && shot.content[0].data.length > 5000); ok('an old reference is refused', /no element e99/.test((await use('click', { ref: 'e99' })).text));

  const box = await js(`(()=>{const r=${img}.getBoundingClientRect();return [r.x,r.y,r.width/${img}.naturalWidth*devicePixelRatio, ${img}.naturalWidth]})()`), size = JSON.parse((await js(`JSON.stringify(${img}.style.aspectRatio.split('/').map(Number))`))), scale = await js(`${img}.getBoundingClientRect().width / ${size[0]}`);
  for (const t of ['mousePressed', 'mouseReleased']) await h.cdp('Input.dispatchMouseEvent', { type: t, x: box[0] + 200 * scale, y: box[1] + 180 * scale, button: 'left', clickCount: 1 }); await sleep(500); ok('the user\'s click lands on the right spot', /Diklik 2/.test((await use('read_page')).text));
  await use('click', { ref: (await use('read_page')).text.match(/\[(e\d+)\][^\n]*Nama/)[1] }); await js(`document.querySelector('.stage').focus()`); await h.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x' }); await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 }); await sleep(300); ok('the user\'s typing too', /Nama[^\n]*value="[^"]*x/.test((await use('read_page')).text));
  await use('set_size', { size: 'phone' }); await until('phone size', `${img}.style.aspectRatio === '390 / 844'`); await use('set_size', { size: 'computer' });
  await js(`document.querySelector('.page-bar [title^="Add a screenshot"]').click()`); await until('a screenshot goes into the message', `!!document.querySelector('#chips img')`);
  await use('click', { ref: (await use('read_page')).text.match(/\[(e\d+)\][^\n]*Halaman dua/)[1] }); await until('a new window opens in the same page', `document.querySelector('.page-bar input').value === 'http://localhost:${port}/dua'`); await js(`document.querySelector('.page-bar [title="Back"]').click()`); await until('back', `document.querySelector('.page-bar input').value === 'http://localhost:${port}/'`);

  const outside = use('open_page', { url: 'https://example.com' }); await until('sites outside are asked about first', `/Let [^]* use example\\.com/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); ok('the user refused', /did not allow example\.com/.test((await outside).text) && (await outside).isError); ok('files of the computer cannot be opened', /Only http/.test((await use('open_page', { url: 'file:///C:/Windows/win.ini' })).text));
  const closed = await use('open_page', { url: 'localhost:9' }); ok('a server that is down is explained', /could not be opened: (connection refused|unsafe port)/.test(closed.text));
  await js(`document.querySelector('.side-bar [title^="Close panel"]').click()`); ok('agents can still use it with the panel closed', /Opened/.test((await use('open_page', { url: `localhost:${port}` })).text));
  child.stdin.end(); await new Promise((r) => child.on('exit', r)); ok('the server stops together with the agent', true);
});
