// A stand-in for Chrome during dictation: opens no microphone and does not contact Google. Used through `AIO_CHROME`.
import { appendFileSync, readFileSync, unlinkSync } from 'node:fs';

const url = process.argv.at(-1), log = process.env.FAKE_CHROME_LOG, note = (x) => log && appendFileSync(log, `${x}\n`);
const say = (message) => fetch(`${url}say`, { method: 'POST', body: JSON.stringify(message) }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await (await fetch(url)).text();
  note(`start ${page.match(/lang="([^"]+)"/)[1]} ${process.argv.includes('--headless=new')}`);
  if (page.includes('call transcript')) {
    // A call: the sound really flows from the app, but the text is made up.
    const sound = await fetch(`${url}sound`); note(`sound ${sound.headers.get('content-type')} microphone ${page.includes("'true' === 'true'")}`);
    await say({ listening: true, who: 'others' }); await say({ who: 'others', interim: 'we release' }); await say({ who: 'others', line: 'We release day Thursday.' }); await say({ who: 'others', interim: '' }); await say({ who: 'others', line: 'Agreed?' }); await say({ who: 'me', line: 'Agreed, me prepare notes.' }); await say({ who: 'others', interim: 'thank ka' });
    let going = true;
    // What a test wants them to say next, and a voice to be seen.
    (async () => { for (; going; await sleep(100)) { await say({ levels: { others: 0.008 + 0.003 * Math.random(), me: 0 } }).catch(() => {}); let next = ''; try { next = readFileSync(`${log}.next`, 'utf8'); unlinkSync(`${log}.next`); } catch { /* Nothing to say. */ } if (next) { note(`said ${next}`); await say({ who: 'others', interim: next }); await say({ who: 'others', line: next }); await say({ who: 'others', interim: '' }); } } })();
    for (;;) if (await (await fetch(`${url}stop`)).text() === 'stop') break;
    going = false;
    await say({ who: 'others', line: 'Thank you.' }); await say({ ended: true }); note('finished'); process.exit();
  }
  if (page.includes('voice message')) {
    const bytes = (await (await fetch(`${url}sound`)).arrayBuffer()).byteLength;
    await say({ listening: true }); await say({ line: `voice note words ${(bytes / 32000).toFixed(2)}` }); await say({ ended: true }); process.exit();
  }
  if (process.env.AIO_SPOKEN && page.includes("if ('true' === 'true')")) {
    const reader = (await fetch(url + 'sound')).body.getReader();
    const { value } = await reader.read();
    note('selected PCM ' + value.byteLength);
    await reader.cancel();
  }
  // What Chrome says while Windows keeps the microphone to itself.
  if (process.env.AIO_MICROPHONE && readFileSync(process.env.AIO_MICROPHONE, 'utf8').startsWith('Deny')) { await say({ error: 'not-allowed' }); await say({ ended: true }); note('left'); process.exit(); }
  await say({ listening: true });
  await say({ text: '', interim: 'please per' });
  await say({ text: 'please fix', interim: 'the log' });
  // A voice that rises and falls.
  let speaking = true;
  (async () => { for (let i = 0; speaking; i++) { await say({ level: 0.06 + 0.055 * Math.sin(i / 2.3) * Math.cos(i / 5) }).catch(() => {}); await sleep(100); } })();
  for (;;) {
    const answer = await (await fetch(`${url}stop`)).text();
    if (answer === 'stop') break;
  }
  speaking = false;
  await sleep(200);
  await say({ text: 'please fix the login', interim: '' });
  await say({ ended: true });
  note('finished');
} catch { note('left'); }
