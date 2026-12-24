// Sesi yang saling tahu: daftar, membaca, mengirim pesan, dan kartu usulan tugas.
import { readFileSync, rmSync } from 'node:fs';
import { connect, disconnect, start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('tes antar'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`GAGAL: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, log = `document.querySelector('#scroll .log').innerText`, title = `${id('title')}.textContent`;
const submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), open = (name) => js(`[...(${h.mine}).querySelectorAll('.open')].find((b) => b.textContent.includes(${JSON.stringify(name)})).click()`), card = (label) => js(`[...document.querySelectorAll('.idea button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'crossing', 'devin-wakes'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('siap', ready);
  await type('sesi pertama'); await key('Enter'); await until('sesi pertama jalan', `${idle} && /Echo: sesi pertama/.test(${log})`);
  await click('#new'); await until('sesi baru', `${ready} && ${title} === 'New session'`); await type('sesi kedua'); await key('Enter'); await until('sesi kedua jalan', `${idle} && /Echo: sesi kedua/.test(${log})`);
  const saved = Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((s) => s.title === 'sesi kedua').servers.find((x) => x.name === 'sessions'); ok('Devin mendapat alatnya', saved);
  const agent = connect({ ...saved, env: Object.fromEntries(saved.env.map((e) => [e.name, e.value])) });
  let r = await agent('list', { search: 'pertama' }); const other = r.text.match(/id (\S+): “sesi pertama”/)?.[1]; ok('melihat sesi lain', other && /Devin, in tes antar, idle/.test(r.text), r.text);
  r = await agent('read', { session: other }); ok('membaca isinya tanpa ditanya, karena proyeknya sama', /User: sesi pertama[^]*Echo:/.test(r.text) && !await js(dialog), r.text);
  let asked = agent('send', { session: other, message: 'Skemanya berubah' }); await until('pengguna ditanya dulu', `/Let Devin send messages to “sesi pertama”/.test(${dialog})`); await submit(); r = await asked; ok('terkirim', /^Sent/.test(r.text), r.text);
  await open('sesi pertama'); await until('tampil sebagai pesan dari sesi lain', `${idle} && document.querySelector('.user .from')?.textContent === 'From “sesi kedua”' && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'Skemanya berubah'`); await h.shot('antarsesi');
  await click('.user .from'); await until('tautannya membuka asalnya', `${title} === 'sesi kedua'`);
  r = await agent('send', { session: other, message: 'SLOW kedua' }); ok('berikutnya tidak ditanya lagi', /^Sent/.test(r.text)); r = await agent('send', { session: other, message: 'ketiga' }); ok('yang sedang bekerja diantrekan', /^Queued/.test(r.text), r.text);
  await open('sesi pertama'); await until('antrean tampil rapi', `/Queued\\s*ketiga/.test(${id('queue')}.innerText)`); await until('antreannya dikerjakan', `${idle} && [...document.querySelectorAll('.user .text')].at(-1).textContent.trim() === 'ketiga'`, 20000);

  await open('sesi kedua'); const task = { title: 'Perbaiki tes', why: 'Tesnya gagal di Windows.', message: 'Perbaiki tes login' };
  r = await agent('suggest', task); await until('kartu usulan', `/Suggested task\\s*Perbaiki tes\\s*Tesnya gagal/.test(document.querySelector('.idea')?.innerText)`); await h.shot('usulan-tugas'); await card('Dismiss'); await until('diabaikan', `!document.querySelector('.idea') && /Dismissed: Perbaiki tes/.test(${log})`);
  await agent('suggest', task); await until('diusulkan lagi', `!!document.querySelector('.idea')`); await card('Start session'); await until('jalan di sesinya sendiri', `/is running in its own session/.test(${log}) && ${title} === 'sesi kedua'`); await click('.offer button'); await until('sesinya terbuka', `${title} === 'Perbaiki tes' && ${idle} && /Echo: Perbaiki tes login/.test(${log})`);
  await open('sesi kedua'); await agent('suggest', { ...task, title: 'Di salinan' }); await until('kartu', `!!document.querySelector('.idea')`); await card('Start in a worktree'); await until('dibuat', `/Di salinan” is running/.test(${log})`, 15000); await js(`[...document.querySelectorAll('.offer button')].at(-1).click()`); await until('di worktree', `${title} === 'Di salinan' && ${id('where-name')}.textContent === 'Worktree' && ${idle}`);
  await open('sesi kedua'); await agent('suggest', { ...task, title: 'Di sini' }); await until('kartu', `!!document.querySelector('.idea')`); await card('Do it here'); await until('dikerjakan di sini', `${idle} && /Echo: Perbaiki tes login/.test(${log}) && ${title} === 'sesi kedua'`); disconnect();
});
