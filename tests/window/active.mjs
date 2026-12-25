// The Active section: what is used now, from every folder and both agents.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test active'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = `[...document.querySelectorAll('#sessions section')].find((x) => x.querySelector('.name').textContent.trim() === 'Active')`, names = (of) => `[...((${of})?.querySelectorAll('li .open') ?? [])].map((x) => x.textContent).filter((x) => x.startsWith('with ')).join()`;
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model')`, more = (text) => js(`[...(${section}).querySelectorAll('li')].find((x) => x.querySelector('.open').textContent === '${text}').querySelector('.act').click()`);
await h.run(async () => {
  for (const agent of ['devin', 'claude']) {
    await js(`['panel', 'saved', 'only', 'session-order', 'active-left', 'active'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"${agent}"'); location.reload()`); await sleep(1000); await until(`${agent} is ready`, ready, 15000);
    await type(`with ${agent}`); await key('Enter'); await until('answered', `${idle} && ${h.text}.toLowerCase().includes("echo: with ${agent}")`, 15000);
  }
  await until('both agents, newest first', `${names(section)} === 'with claude,with devin' && ${names(h.mine)} === 'with claude,with devin'`); await h.shot('active');
  await js(`(${h.mine}).querySelector('.group .name').click()`); await until('still there with its folder closed', `${names(h.mine)} === '' && ${names(section)} === 'with claude,with devin'`); await h.shot('active-closed'); await js(`(${h.mine}).querySelector('.group .name').click()`);
  await more('with devin'); await h.item('Remove from Active'); await until('taken out, but still in its folder', `${names(section)} === 'with claude' && ${names(h.mine)} === 'with claude,with devin'`);
  await js(`[...(${h.mine}).querySelectorAll('.open')].find((x) => x.textContent === 'with devin').click()`); await until('opened', `${ready} && ${id('title')}.textContent === 'with devin'`, 15000); await type('again'); await key('Enter'); await until('back when it is used', `${idle} && ${names(section)} === 'with devin,with claude'`, 15000);
  await js(`(${section}).querySelector('.group .name').click()`); await until('folded', `${names(section)} === '' && !!(${section})`); await js(`(${section}).querySelector('.group .name').click()`);
  await js(`document.querySelector('#agent-filter .how').click()`); await h.item('Show active sessions on top'); await until('turned off', `!(${section}) && ${names(h.mine)} === 'with devin,with claude'`);
  await js(`['active', 'active-left', 'agent'].forEach((k) => localStorage.removeItem(k))`);
});
