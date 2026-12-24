// Pratinjau browser: Edge asli tanpa jendela, dipakai pengguna lewat panel dan agent lewat server MCP yang sungguhan.
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const page = `<!doctype html><title>Uji</title><body style="margin:0;font:20px sans-serif;background:#cfe8ff"><h1>Halo dunia</h1><p>Teks biasa</p>
<button id=b style="position:absolute;left:100px;top:150px;width:200px;height:60px" onclick="this.textContent='Diklik '+(++n)">Tekan aku</button><label style="position:absolute;top:240px">Nama <input id=i onchange="document.title=this.value" onkeydown="if(event.key==='Enter')o.textContent='Kirim: '+this.value"></label><input type=password value=rahasia style="position:absolute;top:290px">
<select id=s style="position:absolute;top:330px"><option>Merah<option>Biru</select><p id=o style="position:absolute;top:360px"></p><a href="/dua" target=_blank style="position:absolute;top:420px">Halaman dua</a><script>let n=0;console.log('mulai');setTimeout(()=>{throw new Error('rusak sengaja')},50)</script>`;
const server = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(q.url === '/dua' ? '<title>Dua</title><h1>Ini halaman dua</h1>' : page); }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
const h = await start('tes b'), { until, js, id, key, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, img = `document.querySelector('.preview .stage img')`;
let child;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'agent-preview'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); location.reload()`); await sleep(1000); await until('sesi Claude', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  const dir = `${process.env.LOCALAPPDATA}\\local.duet.app\\servers`, config = readdirSync(dir).map((f) => `${dir}\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).map((f) => JSON.parse(readFileSync(f, 'utf8')).mcpServers.preview).find((x) => x?.env.AIO_RELAY_FOLDER === h.repo); ok('server disertakan di sesi', Boolean(config));
  child = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, windowsHide: true }); let b = '', n = 0; const wait = new Map();
  child.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); wait.get(m.id)?.(m.result ?? m.error); } });
  const ask = (method, params) => new Promise((r) => { wait.set(++n, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); }), use = async (name, args = {}) => { const r = await ask('tools/call', { name, arguments: args }); return { ...r, text: r.content?.map((c) => c.text ?? `[${c.type}]`).join(' ') ?? JSON.stringify(r) }; };
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {} }); ok('alatnya terdaftar', (await ask('tools/list', {})).tools.length === 10);
  ok('belum ada halaman: diberi tahu', /Use open_page first/.test((await use('screenshot')).text));

  const opened = await use('open_page', { url: `localhost:${port}` }); ok('agent membuka halaman', /Opened/.test(opened.text) && /1 console error/.test(opened.text)); await until('pengguna melihat halaman yang sama', `${img}?.naturalWidth > 100 && document.querySelector('.page-bar input').value === 'http://localhost:${port}/' && document.querySelector('.page-errors').textContent === '1 error'`); await sleep(400); await h.shot('pratinjau');
  const read = (await use('read_page')).text, ref = (label) => read.match(new RegExp(`\\[(e\\d+)\\][^\\n]*${label}`))[1]; ok('halaman terbaca dengan rujukan', /# Halo dunia/.test(read) && /Teks biasa/.test(read) && /button "Tekan aku"/.test(read)); ok('isi kata sandi tidak ikut', !/rahasia/.test(read) && /password[^\n]*\(hidden\)/.test(read));
  ok('agent mengklik', /Clicked “Tekan aku”/.test((await use('click', { ref: ref('Tekan aku') })).text) && /Diklik 1/.test((await use('read_page')).text));
  await use('type_text', { ref: ref('"Nama"'), text: 'Budi é 日本', submit: true }); ok('agent mengetik dan mengirim', /Kirim: Budi é 日本/.test((await use('read_page')).text)); await use('type_text', { ref: ref('select'), text: 'Biru' }); ok('agent memilih dari daftar', /select[^\n]*value="Biru"/.test((await use('read_page')).text));
  ok('konsol terbaca', /\[log\] mulai[^]*rusak sengaja/.test((await use('console')).text)); const shot = await use('screenshot'); ok('gambar untuk agent', shot.content[0].mimeType === 'image/jpeg' && shot.content[0].data.length > 5000); ok('rujukan lama ditolak', /no element e99/.test((await use('click', { ref: 'e99' })).text));

  const box = await js(`(()=>{const r=${img}.getBoundingClientRect();return [r.x,r.y,r.width/${img}.naturalWidth*devicePixelRatio, ${img}.naturalWidth]})()`), size = JSON.parse((await js(`JSON.stringify(${img}.style.aspectRatio.split('/').map(Number))`))), scale = await js(`${img}.getBoundingClientRect().width / ${size[0]}`);
  for (const t of ['mousePressed', 'mouseReleased']) await h.cdp('Input.dispatchMouseEvent', { type: t, x: box[0] + 200 * scale, y: box[1] + 180 * scale, button: 'left', clickCount: 1 }); await sleep(500); ok('klik pengguna sampai di titik yang tepat', /Diklik 2/.test((await use('read_page')).text));
  await use('click', { ref: (await use('read_page')).text.match(/\[(e\d+)\][^\n]*Nama/)[1] }); await js(`document.querySelector('.stage').focus()`); await h.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88, text: 'x' }); await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 }); await sleep(300); ok('ketikan pengguna juga', /Nama[^\n]*value="[^"]*x/.test((await use('read_page')).text));
  await use('set_size', { size: 'phone' }); await until('ukuran ponsel', `${img}.style.aspectRatio === '390 / 844'`); await use('set_size', { size: 'computer' });
  await js(`document.querySelector('.page-bar [title^="Add a screenshot"]').click()`); await until('tangkapan layar masuk ke pesan', `!!document.querySelector('#chips img')`);
  await use('click', { ref: (await use('read_page')).text.match(/\[(e\d+)\][^\n]*Halaman dua/)[1] }); await until('jendela baru dibuka di halaman yang sama', `document.querySelector('.page-bar input').value === 'http://localhost:${port}/dua'`); await js(`document.querySelector('.page-bar [title="Back"]').click()`); await until('kembali', `document.querySelector('.page-bar input').value === 'http://localhost:${port}/'`);

  const outside = use('open_page', { url: 'https://example.com' }); await until('situs luar ditanyakan dulu', `/Let [^]* use example\\.com/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog [type=button]').click()`); ok('ditolak pengguna', /did not allow example\.com/.test((await outside).text) && (await outside).isError); ok('berkas komputer tidak bisa dibuka', /Only http/.test((await use('open_page', { url: 'file:///C:/Windows/win.ini' })).text));
  const closed = await use('open_page', { url: 'localhost:9' }); ok('server mati dijelaskan', /could not be opened: (connection refused|unsafe port)/.test(closed.text));
  await js(`document.querySelector('.side-bar [title^="Close panel"]').click()`); ok('tetap bisa dipakai agent saat panel ditutup', /Opened/.test((await use('open_page', { url: `localhost:${port}` })).text));
  child.stdin.end(); await new Promise((r) => child.on('exit', r)); ok('server berhenti bersama agent', true);
});
