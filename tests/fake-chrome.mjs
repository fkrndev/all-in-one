// Chrome tiruan untuk dikte: tidak membuka mikrofon dan tidak menghubungi Google. Dipakai lewat `AIO_CHROME`.
import { appendFileSync } from 'node:fs';

const url = process.argv.at(-1), log = process.env.FAKE_CHROME_LOG, note = (x) => log && appendFileSync(log, `${x}\n`);
const say = (message) => fetch(`${url}say`, { method: 'POST', body: JSON.stringify(message) }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await (await fetch(url)).text();
  note(`mulai ${page.match(/lang="([^"]+)"/)[1]} ${process.argv.includes('--headless=new')}`);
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
