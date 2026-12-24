// A stand-in for Chrome during dictation: opens no microphone and does not contact Google. Used through `AIO_CHROME`.
import { appendFileSync } from 'node:fs';

const url = process.argv.at(-1), log = process.env.FAKE_CHROME_LOG, note = (x) => log && appendFileSync(log, `${x}\n`);
const say = (message) => fetch(`${url}say`, { method: 'POST', body: JSON.stringify(message) }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await (await fetch(url)).text();
  note(`start ${page.match(/lang="([^"]+)"/)[1]} ${process.argv.includes('--headless=new')}`);
  if (page.includes('call transcript')) {
    // A call: the sound really flows from the app, but the text is made up.
    const sound = await fetch(`${url}sound`); note(`sound ${sound.headers.get('content-type')} microphone ${page.includes("'true' === 'true'")}`);
    await say({ listening: true, who: 'others' }); await say({ who: 'others', interim: 'we release' }); await say({ who: 'others', line: 'We release day Thursday.' }); await say({ who: 'others', interim: '' }); await say({ who: 'others', line: 'Agreed?' }); await say({ who: 'me', line: 'Agreed, me prepare notes.' }); await say({ who: 'others', interim: 'thank ka' });
    for (;;) if (await (await fetch(`${url}stop`)).text() === 'stop') break;
    await say({ who: 'others', line: 'Thank you.' }); await say({ ended: true }); note('finished'); process.exit();
  }
  await say({ listening: true });
  await say({ text: '', interim: 'please per' });
  await say({ text: 'please fix', interim: 'page log' });
  for (;;) {
    const answer = await (await fetch(`${url}stop`)).text();
    if (answer === 'stop') break;
  }
  await sleep(200);
  await say({ text: 'please fix page login', interim: '' });
  await say({ ended: true });
  note('finished');
} catch { note('left'); }
