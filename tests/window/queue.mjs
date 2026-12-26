// The queue: another order by dragging or with the arrow keys, sending a message instead of the running work, and removing one.
import { rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test q'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`, order = `[...document.querySelectorAll('#queue .waiting > span')].map((x) => x.textContent).join()`, sent = `[...document.querySelectorAll('#scroll .user .text')].map((x) => x.textContent.trim()).join()`;
const queue = async (text) => { await type(text); await key('Enter', 'Enter', 2); await until(`${text} waits`, `${order}.split(',').includes('${text}')`); };
const press = (text, label) => js(`[...[...document.querySelectorAll('#queue .waiting')].find((x) => x.querySelector('span').textContent === '${text}').querySelectorAll('button')].find((b) => b.ariaLabel === '${label}').click()`);
const middle = (text) => js(`(() => { const r = [...document.querySelectorAll('#queue .waiting')].find((x) => x.querySelector('span').textContent === '${text}').querySelector('.mover').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
const mouse = (type, [x, y], buttons) => h.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'view'].forEach((k) => localStorage.removeItem(k))`);
  for (const agent of ['devin', 'claude']) {
    await js(`localStorage.setItem('agent', '"${agent}"'); location.reload()`); await sleep(1000); await until(agent, `${ready} && ${id('agent-name')}.textContent.toLowerCase() === '${agent}'`); await js(`document.getElementById('new').click()`); await until('new session', `${ready} && ${id('title')}.textContent === 'New session'`);
    await type('SLOW work'); await key('Enter'); await until('works', `${id('send')}.dataset.stops === 'true'`); for (const text of ['one', 'two', 'three']) await queue(text);
    const from = await middle('three'), to = await middle('one'); await mouse('mousePressed', from, 1); for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', [from[0], from[1] + ((to[1] - 12 - from[1]) * i) / 8], 1); await sleep(40); } await until('dragged to the top while the agent works', `${order} === 'three,one,two' && !!document.querySelector('.waiting.held') && document.querySelector('.carried')?.textContent === 'three'`); await h.shot(`queue-${agent}`); await mouse('mouseReleased', to, 0); await until('let go', `!document.querySelector('.waiting.held, .carried')`);
    await js(`document.querySelector('#queue .waiting .mover').focus()`); for (const down of ['one,three,two', 'one,two,three']) { await h.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 }); await until(`the arrow keys: ${down}`, `${order} === '${down}' && document.activeElement.className === 'mover'`); }
    await press('one', 'Remove from the queue'); await until('removed', `${order} === 'two,three'`);
    await queue('SLOW four'); await press('SLOW four', 'Stop and send'); await until('the work is stopped, and the message sent', `${order} === 'two,three' && ${sent} === 'SLOW work,SLOW four' && ${id('send')}.dataset.stops === 'true'`, 6000); ok('the stopped work says so', await js(`/Stopped\\./.test(${id('scroll')}.innerText)`));
    await until('then the rest in the new order', `${idle} && ${sent} === 'SLOW work,SLOW four,two,three'`, 25000); ok('nothing is left', await js(`${id('queue')}.hidden`));
  }
  // Changing one that waits; the one being changed is not sent meanwhile.
  const field = `document.querySelector('#queue .requeue')`, write = (t) => js(`(() => { const f = ${field}; f.value = ${JSON.stringify(t)}; f.dispatchEvent(new Event('input')); f.focus(); })()`);
  await js(`document.getElementById('new').click()`); await until('new session again', `${ready} && ${id('title')}.textContent === 'New session'`); await type('SLOW edit'); await key('Enter'); await until('works again', `${id('send')}.dataset.stops === 'true'`); for (const text of ['kiwi', 'mango']) await queue(text);
  await press('mango', 'Edit'); await until('can be changed', `document.activeElement === ${field} && ${field}.value === 'mango'`); await h.shot('queue-edit'); await write('no'); await key('Escape'); await until('Escape leaves it, and the agent goes on', `!${field} && ${order} === 'kiwi,mango' && ${id('send')}.dataset.stops === 'true'`);
  await press('mango', 'Edit'); await until('open again', `document.activeElement === ${field}`); await write('ripe mango'); await key('Enter'); await until('changed in its place', `!${field} && ${order} === 'kiwi,ripe mango'`);
  await press('kiwi', 'Edit'); await until('the first one', `document.activeElement === ${field}`); await until('the work ends', idle, 20000); await sleep(600); ok('nothing is sent while it is being changed', await js(`${sent} === 'SLOW edit' && !!${field}`)); await write('green kiwi'); await key('Enter'); await until('then both go, as they are now', `${idle} && ${sent} === 'SLOW edit,green kiwi,ripe mango' && ${id('queue')}.hidden`, 15000);
  await js(`localStorage.removeItem('agent')`);
});
