// A stand-in for Chrome during dictation: opens no microphone and does not contact Google. Used through `AIO_CHROME`.
import { appendFileSync } from 'node:fs';

const url = process.argv.at(-1), log = process.env.FAKE_CHROME_LOG, note = (x) => log && appendFileSync(log, `${x}\n`);
const say = (message) => fetch(`${url}say`, { method: 'POST', body: JSON.stringify(message) }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await (await fetch(url)).text();
  note(`mulai ${page.match(/lang="([^"]+)"/)[1]} ${process.argv.includes('--headless=new')}`);
  if (page.includes('call transcript')) {
    // A call: the sound really flows from the app, but the text is made up.
    const sound = await fetch(`${url}sound`); note(`suara ${sound.headers.get('content-type')} mikrofon ${page.includes("'true' === 'true'")}`);
    await say({ listening: true, who: 'others' }); await say({ who: 'others', interim: 'kita rilis' }); await say({ who: 'others', line: 'Kita rilis hari Kamis.' }); await say({ who: 'others', interim: '' }); await say({ who: 'others', line: 'Setuju?' }); await say({ who: 'me', line: 'Setuju, saya siapkan catatannya.' }); await say({ who: 'others', interim: 'terima ka' });
    for (;;) if (await (await fetch(`${url}stop`)).text() === 'stop') break;
    await say({ who: 'others', line: 'Terima kasih.' }); await say({ ended: true }); note('selesai'); process.exit();
  }
  await say({ listening: true });
  await say({ text: '', interim: 'tolong per' });
  await say({ text: 'tolong perbaiki', interim: 'halaman log' });
  for (;;) {
    const answer = await (await fetch(`${url}stop`)).text();
    if (answer === 'stop') break;
  }
  await sleep(200);
  await say({ text: 'tolong perbaiki halaman login', interim: '' });
  await say({ ended: true });
  note('selesai');
} catch { note('ditinggal'); }
