// A new Devin version wakes up by itself after a background command ends, and updating from the Settings page.
import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true }); rmSync(`${process.env.FAKE_DEVIN_STATE}.version`, { force: true });
const h = await start('test wake'), { until, js, id, key, type, idle, text } = h, log = `document.querySelector('.log').innerText`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), told = `[...document.querySelectorAll('.note')].filter((n) => /Background task finished/.test(n.textContent)).length`;
const send = async (t) => { await type(t); await key('Enter'); }, row = `[...document.querySelectorAll('.settings .item')].find((x) => x.querySelector('strong')?.textContent === 'Devin command line')`;
await h.run(async () => {
  await js(`localStorage.removeItem('devin-wakes'); localStorage.setItem('agent', '"devin"'); localStorage.setItem('patience', '3000')`); await js('location.reload()'); await sleep(800); await until('opened again', `!!document.querySelector('#options .model') && !${id('input')}.disabled`);
  await key(',', 'Comma', 2); await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }))`); await h.settings('Providers', 'Devin'); await until('the version shows', `/Version 3000\\.17\\.16/.test((${row})?.textContent)`);
  await js(`(${row}).querySelector('button').click()`); await until('the new version is read', `/to 3000\\.18\\.2/.test((${row})?.textContent)`, 40000);
  await js(`${id('new')}.click()`); await until('back in the session', `!!document.querySelector('.log')`); await sleep(1500);
  await send('BACKGROUND WAKE one'); await until('first turn finished', `${idle} && ${text}.includes('BACKGROUND WAKE one')`);
  await until('Devin wakes up by itself and is seen working', `/Devin continued by itself/.test(${log}) && ${id('send')}.dataset.stops === 'true'`, 10000); await until('its own turn finished', `${idle} && ${text}.includes('Woke up by myself.')`, 12000);
  await sleep(4500); if (await js(told) !== 0) throw new Error('Devin was told although it woke up by itself'); console.log('ok   not told twice');
  await js(`localStorage.removeItem('devin-wakes')`); await send('BACKGROUND two'); await until('did not wake up: the fallback is still sent', `${told} === 1 && ${idle} && ${text}.includes('Exit code: 2')`, 15000);
});
