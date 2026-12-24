// Agents that need time to start: the box works from the start, messages wait where they can be seen, and movement shows that something is going on.
import { rmSync, writeFileSync } from 'node:fs';
import { start } from './lib.mjs';

const files = { devin: process.env.FAKE_DEVIN_STATE, claude: process.env.FAKE_CLAUDE_STATE }; for (const file of Object.values(files)) { rmSync(file, { force: true }); rmSync(`${file}.slow`, { force: true }); }
const h = await start('test wake up'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const waking = `(${id('waking')}.hidden ? '' : ${id('waking')}.innerText.replace(/\\s+/g, ' '))`, sent = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.textContent.trim()).join()`, order = `[...document.querySelectorAll('#queue .waiting > span')].map((x) => x.textContent).join()`, ready = `!!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
await h.run(async () => {
  for (const [agent, name] of [['devin', 'Devin'], ['claude', 'Claude']]) {
    await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"${agent}"')`); writeFileSync(`${files[agent]}.slow`, '3500');
    await js(`location.reload()`); await sleep(500); await until(`${name}: says that it is starting, and the box works`, `/^Starting ${name}… You can already type/.test(${waking}) && !${id('input')}.disabled`, 3000);
    await type(`early ${agent}`); await key('Enter'); await until('Enter is not lost', `/Your message will be sent as soon as it is ready/.test(${waking})`, 2000); ok('nothing was sent yet', await js(`${id('input')}.value === 'early ${agent}' && ${sent} === ''`)); await h.shot(`waking-${agent}`);
    await until('sent by itself', `${idle} && ${sent} === 'early ${agent}' && ${id('input')}.value === '' && ${waking} === ''`, 15000);

    // A page that loads again finds Claude's process still running, so it is put to sleep first.
    if (agent === 'claude') await js(`(async () => { const { invoke } = window.__TAURI__.core; for (const s of await invoke('list_sessions', { place: null })) if (s.cwd.toLowerCase() === ${JSON.stringify(h.repo.toLowerCase())} && s.sessionId.startsWith('claude:')) await invoke('claude_sleep', { session: s.sessionId }); })()`);
    await js(`location.reload()`); await sleep(800); await until('open again', `!!(${h.mine})?.querySelector('li')`, 15000); await js(`[...(${h.mine}).querySelectorAll('.open')].find((x) => x.textContent === 'early ${agent}').click()`); await until('says that it connects', `/^Connecting to ${name}…/.test(${waking})`, 3000);
    await type('first'); await key('Enter'); await until('the message waits in the queue', `${order} === 'first' && ${id('input')}.value === ''`, 2000); await type('second'); await key('Enter'); await type('third'); await key('Enter'); await until('and so do more', `${order} === 'first,second,third' && /Your message will be sent/.test(${waking})`, 2000);
    await js(`[...document.querySelectorAll('#queue .waiting')][1].querySelector('[title^="Remove"]').click()`); await until('one is taken back', `${order} === 'first,third'`); await h.shot(`queued-${agent}`); await until('each is sent once, in order', `${idle} && ${sent} === 'early ${agent},first,third' && ${id('queue')}.hidden && ${waking} === ''`, 20000);
    rmSync(`${files[agent]}.slow`);
  }
  const media = (value) => h.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] }), moving = `document.querySelector('.orbit b')?.getAnimations().some((a) => a.playState === 'running')`;
  await media('reduce'); await type('SLOW'); await key('Enter'); await until('the light moves, although Windows shows no animations', `${moving} && document.querySelector('.status .spark i').getAnimations().length > 0`); const at = `document.querySelector('.orbit b').getBoundingClientRect().x`, first = await js(at); await sleep(1500); ok('and keeps moving', await js(moving) && await js(at) !== first);
  await js(`document.body.classList.add('still')`); ok('it can be turned off', !await js(moving)); await js(`document.body.classList.remove('still')`); await key('Escape'); await until('stopped', idle);
  await js(`localStorage.removeItem('agent')`);
});
