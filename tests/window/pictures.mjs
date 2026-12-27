// Pictures of steps: small on their row, large with a click.
import { copyFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test pictures'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
copyFileSync(new URL('../../src-tauri/icons/128x128.png', import.meta.url), `${h.repo}\\shot.png`);
const viewer = `document.querySelector('.viewer')`, group = `document.querySelector('.log .group')`;
await h.run(async () => {
  await js(`['panel', 'saved', 'only'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"devin"'); location.reload()`); await sleep(1000); await until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`);
  await type('PICTURE'); await key('Enter'); await until('answered', idle, 15000); await until('on the closed row, where the user sees them', `!${group}.open && ${group}.querySelectorAll(':scope > summary .thumb').length === 2`, 8000); await js(`${group}.open = true`); await until('one picture for the file, one from the result, none for what is gone', `${group}.querySelectorAll('.steps .thumb:not([hidden])').length === 2`); await until('on the row of the group as well', `${group}.querySelectorAll(':scope > summary .thumb').length === 2`); await h.shot('thumbs');
  await js(`${group}.querySelector(':scope > summary .thumb').click()`); await until('large', `${viewer}?.open && ${viewer}.querySelector('img').naturalWidth === 128 && /shot\\.png · 1 of 2/.test(${viewer}.innerText)`); ok('the row stays as it was', await js(`${group}.open`)); await sleep(200); await h.shot('viewer');
  await key('ArrowRight'); await until('the next one', `/2 of 2/.test(${viewer}.innerText)`); await key('Escape'); await until('Esc closes only that', `!${viewer}`);
  await js(`${group}.querySelectorAll('.steps .thumb')[1].click()`); await until('from its own row', `${viewer}?.open`); await js(`${viewer}.querySelector('img').click()`); ok('a click on it keeps it open', await js(`!!${viewer}`)); await js(`${viewer}.querySelector('.viewer-room').click()`); await until('a click beside it closes it', `!${viewer}`);
  await type('INLINE_OUTPUT'); await key('Enter');
  await until('both image forms and a document in the answer', "document.querySelectorAll('.shown-file img').length === 2 && [...document.querySelectorAll('.shown-file img')].every((i) => i.naturalWidth === 128) && document.querySelector('.shown-card')?.textContent === 'report.txt'", 15000);
  ok('save for each, reveal only for a local file', await js("document.querySelectorAll('.shown-foot [title^=\"Save as\"]').length === 3 && document.querySelectorAll('.shown-foot [title^=\"Show in\"]').length === 1"));
  await h.shot('attachments');
  rmSync(`${h.repo}\\shot.png`); await js(`${group}.querySelector(':scope > summary .thumb').click()`); await until('still there in full size after its file was deleted', `${viewer}?.open && ${viewer}.querySelector('img').naturalWidth === 128 && !/gone|os error/.test(${viewer}.innerText)`); await key('Escape');
  await js(`localStorage.removeItem('agent')`);
});
