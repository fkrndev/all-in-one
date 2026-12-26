// The third agent: Codex, with its permissions, questions, subagents, undoing and handing over.
import { readFileSync, rmSync } from 'node:fs';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_CODEX_STATE]) rmSync(file, { force: true });
const h = await start('test codex'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const input = id('input'), log = `(document.querySelector('#scroll .log')?.textContent ?? '')`, ready = `!${input}.disabled && !!document.querySelector('#options .model')`;
const send = async (text) => { await js(`${input}.focus()`); await type(text); await key('Enter'); }, has = (what, text, ms = 15000) => until(what, `${idle} && ${log}.includes(${JSON.stringify(text)})`, ms);
const pick = async (button, label) => { await js(`document.querySelector('${button}').click()`); await until(`menu for ${label}`, `[...document.querySelectorAll('.menu button')].some((b) => b.textContent.trim().startsWith('${label}'))`); await h.item(label); };
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'open-turns'].forEach((k) => localStorage.removeItem(k)); localStorage.setItem('agent', '"codex"'); location.reload()`); await sleep(1000); await until('ready', ready, 20000);
  ok('its own model', await js(`/GPT-Big/.test(document.querySelector('#options .model').innerText) && ${id('agent-name')}.textContent === 'Codex'`)); await h.settings('Providers', 'Codex'); await until('its account', `/codex@example.com/.test(document.querySelector('.provider .private')?.textContent)`); await js(`${id('leave')}.click()`);

  await send('STATE one'); await has('answers', 'Codex echo: STATE one'); ok('works in the project, asks for the rest', await js(`/"approval":"on-request","sandbox":"workspaceWrite"/.test(${log})`)); await h.shot('codex');
  await send('SHELL please'); await until('asks before the command', `!!document.querySelector('.ask .primary') && /echo hello; exit 3/.test(document.querySelector('.ask').innerText)`); await h.shot('codex-ask'); await js(h.allow); await has('went on', 'Codex echo: SHELL');
  ok('the output with its exit code', await js(`/hello\\s*Exited with code 3/.test(${log})`));
  await send('EDIT and PLAN'); await has('edited', 'Codex echo: EDIT'); ok('the file changed', readFileSync(`${h.repo}\\src\\app.js`, 'utf8').includes('b = 3')); ok('the steps show', await js(`/Look around/.test(${log}) && /Change it/.test(${log})`));
  await send('CHOOSE'); await until('its question', `!!document.querySelector('.question')`); await js(`[...document.querySelectorAll('.question .answer')].find((x) => /SQLite/.test(x.textContent)).click()`); await sleep(200); await js(`document.querySelector('.question .primary')?.click()`); await has('knows the answer', 'You chose SQLite');
  await send('HELPER'); await has('used a subagent', 'Codex echo: HELPER'); await until('it is listed as done', `/1 finished/.test(${id('environment')}.innerText)`);
  await send('SLOW one'); await until('works', `${id('send')}.dataset.stops === 'true'`); await send('more words'); await has('a message during its work joins in', 'Codex echo: SLOW one + more words', 20000);
  await send('SLOW two'); await until('works again', `${id('send')}.dataset.stops === 'true'`); await sleep(400); await js(`${id('send')}.click()`); await until('stopped', idle); ok('without an answer', await js(`!${log}.includes('Codex echo: SLOW two')`));
  await js(`${id('usage')}.click()`); await until('limits of its plan', `/4[02]%/.test(${id('side')}.innerText)`); await h.shot('codex-usage'); await js(`${id('toggle-side')}.click()`);

  // Another model, and everything allowed
  await pick('#options .model', 'GPT-Small'); await pick('#mode button', 'Bypass'); await sleep(300); await js(`document.querySelector('.dialog .primary, .dialog .danger-fill')?.click()`); await sleep(300);
  await send('STATE two'); await has('with the new choices', '"model":"gpt-small-luna"'); ok('nothing is asked anymore', await js(`/"approval":"never","sandbox":"dangerFullAccess"/.test(${log})`));

  // Opened again after a restart of the page
  await js('location.reload()'); await sleep(1000); await until('back', ready, 20000); await js(`[...document.querySelectorAll('#sessions li')].find((x) => /STATE one/.test(x.innerText)).querySelector('.open').click()`); await has('the conversation is still there', 'Codex echo: STATE two'); await send('again'); await has('and goes on', 'Codex echo: again');

  // Another agent takes over, and back
  await pick('#agent', 'Claude'); await until('Claude took over', `${idle} && ${id('agent-name')}.textContent === 'Claude'`, 20000); await send('SHOWNOTE hi'); await has('and knows what happened', 'Codex echo: again'); ok('named right', await js(`/Codex/.test(${log})`));
  await pick('#agent', 'Codex'); await until('back to Codex', `${idle} && ${id('agent-name')}.textContent === 'Codex'`, 20000); await send('and now'); await has('answers after the way back', 'and now'); await h.shot('codex-switched'); await js(`localStorage.removeItem('agent')`);
});
