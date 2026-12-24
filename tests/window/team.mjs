// Devin dan Claude saling bertanya dan memberi tugas, lewat server MCP yang sungguhan.
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes m'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes) => { if (!yes) throw new Error(`GAGAL: ${name}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && !document.querySelector('#mode button').disabled`, env = `${id('environment')}.innerText`, log = `document.querySelector('#scroll .log').innerText`, dialog = `document.querySelector('.dialog')?.innerText`;
const db = () => JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8')), children = [];
function connect({ command, args, env: more }) {
  const p = spawn(command, args, { env: { ...process.env, ...more }, windowsHide: true }); children.push(p); let b = '', n = 0; const wait = new Map();
  p.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); wait.get(m.id)?.(m.result); } });
  return (name, a) => new Promise((r) => { wait.set(++n, (x) => r({ bad: x.isError, text: x.content.map((c) => c.text).join('') })); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: a } })}\n`); });
}
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'teamwork'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"claude"'); localStorage.setItem('team-within', '4000'); location.reload()`); await sleep(1000); await until('sesi Claude', `${ready} && ${id('agent-name')}.textContent === 'Claude'`);
  await type('mulai'); await key('Enter'); await until('sesi berjalan', `${idle} && ${log}.includes('Claude echo: mulai')`);
  const dir = `${process.env.LOCALAPPDATA}\\local.duet.app\\servers`, config = readdirSync(dir).map((f) => `${dir}\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).map((f) => JSON.parse(readFileSync(f, 'utf8')).mcpServers.devin).find((x) => x?.env.AIO_RELAY_FOLDER === h.repo); ok('Claude mendapat alat bernama devin', Boolean(config)); const devin = connect(config);

  let asked = devin('ask', { question: 'halo SERVERS' }); await until('pengguna ditanya sekali', `/Let Claude work with Devin\\?[^]*own quota/.test(${dialog})`); await js(`document.querySelector('.dialog [type=button]').click()`); let r = await asked; await until('dialognya tertutup', `!document.querySelector('.dialog')`); ok('ditolak: tidak ada yang dipanggil', r.bad && /did not allow/.test(r.text));
  asked = devin('ask', { question: 'halo SERVERS' }); await until('ditanya lagi', `!!${dialog}`); await js(`document.querySelector('.dialog [type=submit]').click()`); r = await asked;
  ok('jawaban Devin kembali ke Claude', !r.bad && /^Reply from Devin \(another agent/.test(r.text) && /helping Claude/.test(r.text) && /do not change any files/.test(r.text)); ok('pembantunya tidak bisa memanggil agent lain lagi', /Servers: code-map/.test(r.text) && !/,claude/.test(r.text));
  ok('memakai mode baca', Object.values(db())[0].o.mode === 'ask'); await until('tampil sebagai subagent, bukan sesi baru', `/Background tasks[^]*1 finished/.test(${env}) && (${h.mine}).querySelectorAll('li').length === 1`);

  asked = devin('assign', { title: 'Ubah nilai a', task: 'WORK sekarang' }); await until('izinnya muncul di percakapan Claude', `/Allow Devin \\(helping Claude\\) to run this command\\?/.test(document.querySelector('.ask')?.innerText)`); await until('sedang berjalan', `/Devin: Ubah nilai a/.test(${env})`); await h.shot('tim'); 
  const box = await js(`(() => { const r = (${h.mine}).querySelector('li').getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`); await h.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box }); await sleep(200);
  ok('badge agent, titik status, dan tombol tetap terlihat saat di-hover', await js(`(() => { const li = (${h.mine}).querySelector('li'); return li.matches(':hover') && ['.who', '.dot', '.act'].every((q) => li.querySelector(q)?.getBoundingClientRect().width > 0) && li.scrollWidth <= li.clientWidth; })()`)); await h.shot('hover');
  await sleep(4500); r = await asked; ok('belum selesai: diberi nama tugasnya', /still working[^]*job "h2"/.test(r.text));
  await js(h.allow); r = await devin('wait', { job: 'h2' }); ok('hasil dan file yang berubah', /Echo:[^]*WORK sekarang/.test(r.text) && /Files Devin changed:[^]*src\\app\.js[^]*new\.txt/.test(r.text) && /a = 10/.test(readFileSync(`${h.repo}\\src\\app.js`, 'utf8'))); ok('satu percakapan yang sama', Object.values(db()).length === 1 && Object.values(db())[0].log.filter((u) => u.sessionUpdate === 'user_message_chunk').length === 2 && Object.values(db())[0].o.mode === 'accept-edits');
  ok('tugas yang tidak ada', (await devin('wait', { job: 'h9' })).bad);
  await js(`[...document.querySelectorAll('#environment button')].find((b) => /finished/.test(b.textContent)).click()`); await js(`[...document.querySelectorAll('#environment .label')].find((b) => b.textContent === 'Devin: Ubah nilai a').click()`); await until('langkahnya bisa dilihat', `/Task[^]*Carry out the task|Echo: /.test(document.querySelector('.task-view')?.innerText) && !!document.querySelector('.task-view .tool')`); await click('#toggle-environment');

  asked = devin('ask', { question: 'SLOW' }); await until('bekerja', `document.querySelectorAll('#environment .stop').length === 1`); await sleep(600); await js(`document.querySelector('#environment .stop').click()`); r = await asked; ok('bisa dihentikan pengguna', r.bad && /could not finish/.test(r.text)); await until('tidak ada yang tersisa', `!document.querySelector('#environment .stop')`);
  asked = devin('ask', { question: 'QUOTA' }); r = await asked; ok('kuota habis disampaikan', r.bad && /Quota exhausted/.test(r.text)); ok('tanpa tawaran yang membingungkan', !await js(`/out of quota/.test(${log})`));

  await js(`localStorage.setItem('agent', '"devin"')`); await click('#new'); await until('sesi Devin', `${ready} && ${id('agent-name')}.textContent === 'Devin' && document.querySelectorAll('#scroll .user').length === 0`); await type('mulai juga'); await key('Enter'); await until('berjalan', `${idle} && ${log}.includes('Echo: mulai juga')`);
  const mine = Object.values(db()).find((s) => s.title === 'mulai juga').servers.find((x) => x.name === 'claude'); const claude = connect({ ...mine, env: Object.fromEntries(mine.env.map((e) => [e.name, e.value])) });
  asked = claude('ask', { question: 'apa kabar STATE' }); await until('arah sebaliknya juga ditanya', `/Let Devin work with Claude/.test(${dialog})`); await js(`document.querySelector('.dialog [type=submit]').click()`); r = await asked; ok('Devin mendapat jawaban Claude', /^Reply from Claude/.test(r.text) && /helping Devin/.test(r.text) && /"mode":"default"/.test(r.text) && !/"map":"[^"]*devin/.test(r.text));

  await js(`location.reload()`); await sleep(1500); await until('dibuka ulang: pembantu tidak ada di daftar', `${ready} && (${h.mine})?.querySelectorAll('li').length === 2`); await sleep(1500); ok('dan sudah dihapus', Object.values(db()).length === 1); await js(`localStorage.removeItem('team-within')`);
  for (const p of children) p.stdin.end();
});
