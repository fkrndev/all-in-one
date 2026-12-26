// Updates from Settings: in the background, without a terminal, and with a sign of what is going on. Nothing real is downloaded.
import { createServer } from 'node:http';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

const state = process.env.FAKE_DEVIN_STATE, files = [state, `${state}.version`, `${state}.site`, `${state}.wizard`, process.env.FAKE_CLAUDE_STATE], clean = () => files.forEach((file) => rmSync(file, { force: true }));
clean(); writeFileSync(`${state}.site`, '');
const quote = (text) => `'${text.replaceAll("'", "''")}'`;
// Ends like the official script: with a wizard that must not run here.
const good = `Set-StrictMode -Version Latest\n$ErrorActionPreference = "Stop"\n$EntryExe = 'cmd.exe'\nStart-Sleep -Seconds 3\n[IO.File]::WriteAllText(${quote(`${state}.version`)}, '3000.18.2')\nWrite-Host "Installed devin v3000.18.2"\nfunction cmd.exe { [IO.File]::WriteAllText(${quote(`${state}.wizard`)}, 'ran') }\n\n& $EntryExe setup\n`;
let script = `$ErrorActionPreference = "Stop"\nthrow "Checksum mismatch. Expected a, got b"\n`;
const site = createServer((_, res) => res.end(script)).listen(9334, '127.0.0.1');

const h = await start('test update'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const row = (name) => `[...document.querySelectorAll('.page .item')].find((x) => x.querySelector('strong')?.textContent === '${name} command line')`, about = (name) => `${row(name)}?.querySelector('p').textContent`, button = (name) => `${row(name)}.querySelector('button')`;
const settings = async () => { await h.settings('Providers', 'Devin'); await until('settings', `!!${row('Devin')}`); };
const look = async (name) => { await js(`${row('Devin')}.scrollIntoView({ block: 'center' })`); await sleep(150); await h.shot(name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', ready);
  await type('SLOW'); await key('Enter'); await until('Devin works', `!(${idle})`); await settings(); await until('the version', `${about('Devin')} === 'Version 3000.17.16'`);
  await js(`${button('Devin')}.click()`); await until('waits for Devin', `/starts as soon as Devin is done/.test(${about('Devin')}) && ${button('Devin')}.disabled && ${button('Devin')}.textContent === 'Waiting…'`, 3000);
  await js(`(${h.mine}).querySelector('.open').click()`); await sleep(300); await key('Escape'); await until('Devin stopped', idle, 15000); await settings();
  await until('says why it failed', `${about('Devin')} === 'Not updated. Checksum mismatch. Expected a, got b' && ${button('Devin')}.textContent === 'Try again' && !${button('Devin')}.disabled`, 30000); await look('update-failed');

  script = good; await js(`${button('Devin')}.click()`); await until('it moves while it updates', `/^Updating Devin…/.test(${about('Devin')}) && ${button('Devin')}.disabled && ${button('Devin')}.querySelector('i')?.getAnimations().length > 0`, 3000); await sleep(1000); await look('updating');
  ok('no terminal', await js(`!document.querySelector('.xterm') || !document.querySelector('.xterm').offsetParent`));
  await until('updated', `${about('Devin')} === 'Updated from 3000.17.16 to 3000.18.2.' && !${button('Devin')}.disabled`, 30000); await look('updated'); ok('the wizard did not run', !existsSync(`${state}.wizard`));
  await h.settings('Providers', 'Claude'); await js(`${button('Claude')}.click()`); await until('nothing new for Claude', `${about('Claude')} === 'Version 2.1.300 is the latest.'`, 15000);
  await js(`(${h.mine}).querySelector('.open').click()`); await until('session', ready); await type('after'); await key('Enter'); await until('Devin works again', `${idle} && ${h.text}.includes('Echo: after')`, 20000);
  await js(`localStorage.removeItem('agent')`); site.close(); clean();
});
