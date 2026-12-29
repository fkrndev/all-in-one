// Device changes with fake Chrome, synthetic PCM and a local WhatsApp stand-in.
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { start } from './lib.mjs';

if (!process.env.AIO_WHATSAPP_PRETEND || !process.env.AIO_CHROME?.endsWith('fake-chrome.cmd')) throw Error('Only for the local stand-ins.');
const dir = process.argv[3];
process.env.FAKE_CHROME_LOG = join(dir, 'audio-chrome.log');
process.env.AIO_SPOKEN = join(dir, 'audio-test.wav');
writeFileSync(process.env.AIO_SPOKEN, Buffer.alloc(3244));
process.env.AIO_WHATSAPP_HOME = join(dir, 'audio-home');
mkdirSync(process.env.AIO_WHATSAPP_HOME);
writeFileSync(join(process.env.AIO_WHATSAPP_HOME, 'linked'), '');
const h = await start('test audio'), { js, click, until } = h;
const source = '#dictate-source', saved = "JSON.parse(localStorage.getItem('audio-devices'))", apply = 'dialog[open] button[type=submit]';
// Add test endpoints to the real picker, even on a machine with no audio hardware.
const select = (i, value) => js("(() => { const field = document.querySelectorAll('dialog[open] select')[" + i + "], id = " + JSON.stringify(value) + "; if (id) field.add(new Option(id === 'test-in' ? 'USB mic' : 'Headset', id)); field.value = id; if (field.value !== id) throw Error('Selection failed'); })()");

const dialog = () => until('device picker', "document.querySelector('dialog[open] .audio-choice select')");
const idle = "document.querySelector('#dictate').dataset.state === 'off'";
await h.run(async () => {
  await js("localStorage.removeItem('audio-devices'); localStorage.setItem('dictation-agreed', 'true'); localStorage.removeItem('dictation-local'); location.reload()");
  await new Promise((r) => setTimeout(r, 1000));
  await until('ready', "!document.querySelector('#dictate').disabled && !document.querySelector('#rail-whatsapp').hidden");
  // Exercise real enumeration once. No device is ever opened in this test.
  await click(source); await dialog(); await click('dialog[open] .buttons button[type=button]');
  await click('#dictate');
  await until('dictating', "document.querySelector('#input').value.includes('please fix the log')");
  await click(source); await dialog(); await select(0, 'test-in'); await click(apply);
  await until('microphone selection was saved', saved + "?.source.id === 'test-in'", 4000);
  await until('changing microphones keeps previous words', "document.querySelector('#input').value.includes('please fix the login please fix the log')", 15000);
  if (!readFileSync(process.env.FAKE_CHROME_LOG,'utf8').includes('selected PCM')) throw Error('No native PCM');
  await click('#dictate'); await until('stopped', idle);
  await click(source); await dialog(); await select(0, 'output:test-out'); await click(apply);
  await click('#dictate');
  await until('computer audio needs separate consent', "document.querySelector('dialog[open]')?.innerText.includes('send the selected audio to Google')");
  await click('dialog[open] .buttons button[type=button]'); await until('cancel leaves audio off', idle);
  await js("window.__TAURI__.core.invoke('whatsapp_line',{what:'pretend_ring',chat:'123@s.whatsapp.net',on:null}).then(()=>1)");
  await until('incoming', "!!document.querySelector('.line-answer')"); await click('.line-answer');
  await until('call is active', "!!document.querySelector('.line-mute')"); await click('.line-mute');
  await until('muted', "document.querySelector('.line-mute').ariaPressed === 'true'");
  await click('.line-devices'); await dialog();
  await select(0,'test-in'); await select(1,'test-out'); await click(apply);
  await until('call continues muted with new devices', saved + ".input.id === 'test-in' && " + saved + ".output.id === 'test-out' && document.querySelector('.line-mute').ariaPressed === 'true'");
  await click('.line-end');
  await js('location.reload()'); await new Promise((r) => setTimeout(r, 1000));
  await until('dictation remembers playback', "document.querySelector('#dictate-source').title.includes('Headset')");
  await h.settings('Voice');
  await until('devices saved independently', "document.querySelector('[data-audio-choice=input]')?.innerText === 'USB mic' && document.querySelector('[data-audio-choice=output]')?.innerText === 'Headset'");
  await click('[data-audio-choice=input]'); await dialog();
  await select(0,''); await select(1,''); await click(apply);
  await until('back to Windows defaults', saved + ".input.id === '' && " + saved + ".output.id === '' && " + saved + ".source.id === 'output:test-out'");
  await js("localStorage.removeItem('audio-devices'); localStorage.removeItem('dictation-agreed')");
});
