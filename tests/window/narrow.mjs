// Long names, addresses and commands without a space must fit in every dialog, menu and card. cdp.mjs watches the real dialogs in all other tests.
import { start } from './lib.mjs';

const h = await start('test narrow'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const long = `https://example.com/projects/${'averylongname'.repeat(14)}/details`, box = `[...document.querySelectorAll('.dialog, .menu')].at(-1)`;
/** Everything inside is as wide as the box or less, and no button is cut off. */
const fits = `(() => { const b = ${box}, r = b.getBoundingClientRect(); return b.scrollWidth <= b.clientWidth && [...b.querySelectorAll('*')].every((x) => { const q = x.getBoundingClientRect(); return !q.width || x.closest('.icon') || (q.left >= r.left - 1 && q.right <= r.right + 1); }) && [...b.querySelectorAll('.buttons button')].every((x) => x.getBoundingClientRect().height < 45); })()`;
await h.run(async () => {
  await js(`(async () => { window.ui = await import('/ui.js'); window.make = (await import('/render.js')).el; })()`);
  const kinds = {
    'a question': `ui.confirmAction('Let Devin watch ${long}?', ['${long} opens in a tab.', 'That text is sent to the model.'], 'Allow', false)`,
    'a command': `ui.confirmAction('Start it?', ['It runs.', make('pre', { textContent: 'npm run ${long} --flag' })], 'Allow', false)`,
    'a list of files': `ui.confirmAction('Undo?', ['Changed again.', make('div', { className: 'plan-list' }, make('div', {}, make('code', { textContent: '${long}' })))], 'Undo')`,
    'a name': `ui.askText('Rename ${long}', '${long}')`,
    'a form': `ui.form('Commit ${long}', [make('p', { textContent: '${long}' }), make('textarea', { value: '${long}' }), make('div', { className: 'pick-files' }, make('label', {}, make('input', { type: 'checkbox' }), '${long}')), make('label', { className: 'field' }, 'New branch', make('input', { value: '${long}' })), make('label', {}, make('input', { type: 'checkbox' }), 'Push ${long}')], 'Commit')`,
    'a wide form': `ui.form('Add ${long}', [make('label', { className: 'form-row' }, make('span', { textContent: 'Source ${long}' }), make('input', {}), make('small', { textContent: '${long}' }))], 'Add')`,
    'a menu': `ui.menu(document.getElementById('more'), [{ label: '${long}', detail: '${long}' }, { label: 'Short', note: 'x' }])`,
  };
  for (const [width, height] of [[1366, 729], [420, 600]]) {
    await h.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    for (const [name, open] of Object.entries(kinds)) {
      await js(`(${open}, true)`); await until(`${name} is open`, `!!${box}`); await sleep(250); const good = await js(fits); await h.shot(`narrow-${width}-${name.replaceAll(' ', '-')}`); ok(`${name} fits in ${width}`, good); await key('Escape'); await until('closed', `!document.querySelector('.dialog, .menu')`);
    }
  }
  await h.cdp('Emulation.clearDeviceMetricsOverride');
  await js(`localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`); await type('cards'); await key('Enter'); await until('answered', idle, 15000);
  const log = `document.querySelector('#scroll .log')`;
  await js(`(async () => { const { el } = await import('/render.js'); ${log}.append(el('div', { className: 'offer' }, el('span', { textContent: 'Continues when ${long} changes' }), el('button', { textContent: 'Cancel' })), el('div', { className: 'note', textContent: '${long} changed.' }), el('div', { className: 'ask idea' }, el('small', { textContent: 'Suggested' }), el('strong', { textContent: '${long}' }), el('p', { textContent: '${long}' }))); })()`); await sleep(200); await h.shot('narrow-cards');
  ok('cards in the conversation fit', await js(`(() => { const r = ${log}.getBoundingClientRect(); return [...${log}.querySelectorAll('.offer, .offer *, .note, .idea, .idea *')].every((x) => { const range = document.createRange(); range.selectNodeContents(x); return range.getBoundingClientRect().right <= r.right + 1; }); })()`));
  await type('SLOW'); await key('Enter'); await until('works', `!!document.querySelector('.status')`);
  await js(`(async () => { const { el } = await import('/render.js'), row = document.querySelector('.status'); row.children[1].textContent = 'Running cd /d/project && grep -rn ${long}'; ${log}.append(el('details', { className: 'tool' }, el('summary', {}, el('span', { className: 'what' }, 'Edited ', el('b', { textContent: '${long}' })), el('span', { className: 'plus', textContent: '+1234' }), el('span', { className: 'minus', textContent: 'Failed' })))); })()`); await until('a time', `/s$/.test(document.querySelector('.status').lastChild.textContent)`); await h.shot('narrow-status');
  ok('the time and other short labels stay on one line', await js(`[document.querySelector('.status').lastChild, ...${log}.querySelectorAll('.tool summary > :is(.plus, .minus)')].every((x) => x.getBoundingClientRect().height < 24)`)); await key('Escape'); await until('stopped', idle);
  await js(`localStorage.removeItem('agent')`);
});
