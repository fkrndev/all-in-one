// Muse: connecting through its own window, the small warning, and working in a project by steps it writes into its answers.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { start } from './lib.mjs';

for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE, process.env.FAKE_MUSE_STATE, `${process.env.FAKE_MUSE_STATE}.log`]) rmSync(file, { force: true });
// The page someone signs in on; the cookie comes with the second visit.
let visits = 0, seen = 0;
const site = createServer((_, res) => { visits++; res.writeHead(200, { 'content-type': 'text/html', ...(visits > 1 ? { 'set-cookie': 'hatch_sess=fake-session; HttpOnly; Path=/; Max-Age=3600' } : {}) }); res.end(visits > 1 ? 'in' : '<script>setTimeout(() => location.reload(), 600)</script>'); }).listen(9335, '127.0.0.1');
const h = await start('test muse'), { until, js, id, key, type, idle } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const input = id('input'), log = `(document.querySelector('#scroll .log')?.textContent ?? '')`, ready = `!${input}.disabled && !!document.querySelector('#options .model')`, page = `(document.querySelector('.provider')?.innerText ?? '')`, app = join(h.repo, 'src', 'app.js');
const send = async (text) => { await js(`${input}.focus()`); await type(text); await key('Enter'); }, has = (what, text, ms = 20000) => until(what, `${idle} && ${log}.includes(${JSON.stringify(text)})`, ms), asked = (what, text) => until(what, `!!document.querySelector('.ask .primary') && document.querySelector('.ask').innerText.includes(${JSON.stringify(text)})`, 15000);
const pick = async (button, label) => { await js(`document.querySelector('${button}').click()`); await until(`menu for ${label}`, `[...document.querySelectorAll('.menu button')].some((b) => b.textContent.trim().startsWith('${label}'))`); await h.item(label); };
const press = (label) => js(`[...document.querySelectorAll('.provider button')].find((b) => b.textContent === '${label}').click()`);
writeFileSync(join(h.dir, 'secret.txt'), 'top secret');
const visitsAfter = () => visits > seen;
await h.run(async () => {
  await js(`['panel', 'saved', 'only', 'open-turns', 'agent'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', ready, 20000);
  await h.settings('Providers', 'Muse'); await until('not connected, with a warning', `/Not signed in/.test(${page}) && /Unofficial connection/.test(${page})`); await h.shot('muse-before');
  const kept = join(process.env.AIO_MUSE_HOME, '.config', 'muse-cli'), stale = join(kept, 'config.json'); mkdirSync(kept, { recursive: true }); writeFileSync(stale, '{"cookies_file":"C:/gone/cookies.txt"}');
  await press('Connect'); await until('waits for the sign-in', `/Waiting for you to sign in/.test(${page})`, 15000); await until('connected', `/Test Muse/.test(document.querySelector('.provider').textContent) && /Switch account/.test(${page})`, 30000); await h.shot('muse-connected');
  ok('an old path to the sign-in is dropped', !existsSync(stale));
  ok('its own folder holds the sign-in', existsSync(join(process.env.AIO_MUSE_HOME, '.config', 'muse-cli', 'cookies.txt')) && await js(`!document.documentElement.innerHTML.includes('fake-session')`));
  await js(`${id('close-page')}.click()`); await pick('#agent', 'Muse'); await until('a Muse session', `${ready} && ${id('agent-name')}.textContent === 'Muse'`, 15000);

  await send('STATE one'); await has('answers', 'Muse echo: STATE one'); ok('told how to work', await js(`/"briefed":1/.test(${log})`)); ok('its logo is in the sidebar', await js(`(${h.mine}).querySelector('.who')?.title === 'Muse'`));
  await js(id('connectors') + '.click()');
  await until('cloud and local tools on the Muse connectors page', "['WhatsApp', 'Open muse.ai', 'On this computer', 'notes'].every((s) => document.querySelector('.page')?.innerText.includes(s)) && !document.querySelector('.connector .switch')");
  await js("[...document.querySelectorAll('.connector')].find((c) => c.querySelector('strong').textContent === 'notes').open = true");
  await until('the local server lists its tools', "document.querySelector('.connector[open]')?.innerText.includes('remember')");
  await h.shot('muse-connectors'); await js(id('close-page') + '.click()');
  await send('EDIT please'); await asked('asks before the change', 'app.js'); ok('not yet changed', readFileSync(app, 'utf8').includes('b = 2')); await h.shot('muse-ask'); await js(h.allow); await has('knows the results', 'Result 2 of 2: ok'); ok('the file changed', readFileSync(app, 'utf8').includes('b = 7')); ok('the block itself is not shown', await js(`!${log}.includes('"tool"') && ${log}.includes('I change it.')`));
  await send('SHELL please'); await asked('asks before the command', 'echo from-shell; exit 3'); await js(h.allow); await has('its output came back', 'Exited with code 3');
  await send('OUTSIDE please'); await asked('asks before it leaves the project', 'secret.txt'); await js(`[...document.querySelectorAll('.ask button')].find((b) => /Deny/.test(b.textContent)).click()`); await has('told that it may not', 'The user did not allow this'); ok('nothing was sent', await js(`!${log}.includes('top secret')`));
  await send('APPROVE it'); await has('says that muse.ai waits', 'approval on muse.ai: Send an email'); ok('only for this chat', await js(`!${log}.includes('Post a story')`));
  await send('LOOK'); await has('waits for the answer after "let me look"', 'Here it is: zebra');
  await send('DRAW it'); await until('its picture is shown', `!!document.querySelector('#scroll .shown-file img') && /A small sun/.test(${log})`, 15000); ok('with a way to save it', await js(`!!document.querySelector('.shown-foot [title^="Save as"]')`)); await h.shot('muse-picture');
  await send('LATER please'); await has('done before the picture is', 'It takes a moment.'); await until('and shows it once it comes', `/A late sun/.test(${log})`, 20000);
  await send('SAVE it'); await asked('asks before it saves', 'sun.png'); await js(h.allow); await has('saved here', 'Saved as'); ok('the file is there', readFileSync(join(h.repo, 'pictures', 'sun.png')).length > 50);
  await send('UPLOAD it'); await has('gets a picture of this computer', 'ATTACHED image sun.png');
  await send('MUSE_WATCH'); await has('Muse starts a wait, sees it and cancels it', 'Canceled:'); ok('Muse waits in its own session', await js(log + ".includes('check zebra')"));
  await send('REPORT'); await has('a local document in the conversation', 'Local report');
  await send('SERVERS please'); await has('uses the tools of the app', 'Result 4 of 4: failed'); ok('knows them', await js(`/Result 1 of 4: ok\\][^]*notes: notes about[^]*Result 2 of 4: ok\\][^]*remember[^]*Result 3 of 4: ok/.test(${log})`), await js(log));
  seen = visits; await js(`${id('open-muse')}.click()`); for (let i = 0; i < 40 && !visitsAfter(); i++) await sleep(250); ok('muse.ai opens in its own window', visitsAfter());
  await send('SLOW'); await until('works', `${id('send')}.dataset.stops === 'true'`); await sleep(500); await js(`${id('send')}.click()`); await until('stopped', idle); await sleep(800); ok('also on muse.ai', /chat\.cancel/.test(readFileSync(`${process.env.FAKE_MUSE_STATE}.log`, 'utf8')));
  await send('STATE two'); await has('goes on in the same chat', 'Muse echo: STATE two'); ok('without telling it again', await js(`/STATE two[^]*"briefed":1,"chats":1/.test(${log})`));

  await pick('#mode button', 'Bypass'); await sleep(300); await js(`document.querySelector('.dialog .primary, .dialog .danger-fill')?.click()`); await sleep(300); writeFileSync(app, 'let a = 1;\nlet b = 2;\n'); await send('EDIT again'); await until('nothing is asked in Bypass mode', `${idle} && (${log}.match(/Result 2 of 2: ok/g) ?? []).length === 2`, 20000); ok('changed', readFileSync(app, 'utf8').includes('b = 7')); await h.shot('muse');

  await js('location.reload()'); await sleep(1000); await until('back', ready, 20000); await js(`[...document.querySelectorAll('#sessions li')].find((x) => /STATE one/.test(x.innerText)).querySelector('.open').click()`); await has('the conversation is still there', 'Muse echo: STATE two');
  await until('cloud images and the local report survive replay', "document.querySelectorAll('#scroll .shown-file img').length === 2 && document.querySelectorAll('#scroll .shown-card').length === 1 && document.querySelector('.shown-card').innerText.includes('note me.txt')");
  await send('OPTIONS please'); await until('options to choose from', `[...document.querySelectorAll('.choices button')].map((b) => b.textContent).join() === 'Red wine,Blue sea' && !${log}.includes('hatch_widget') && ${idle}`, 20000); await h.shot('muse-options');
  await js(`document.querySelectorAll('.choices button')[1].click()`); await until('the choice is the next message', `${idle} && ${log}.includes('Muse echo: Blue sea') && document.querySelector('.choices.over [aria-pressed="true"]')?.textContent === 'Blue sea'`, 20000);
  await send('once more'); await has('and goes on', 'Muse echo: once more');
  await pick('#agent', 'Claude'); await until('Claude took over', `${idle} && ${id('agent-name')}.textContent === 'Claude'`, 20000); await send('SHOWNOTE hi'); await has('and knows what happened', 'Muse echo: once more'); ok('named right', await js(`/Muse/.test(${log})`));
  await h.settings('Providers', 'Muse'); await press('Sign out'); await until('asks first', `/Sign out of Muse/.test(document.querySelector('.dialog')?.innerText)`); await js(`document.querySelector('.dialog .danger-fill').click()`); await until('signed out', `/Not signed in/.test(${page})`, 15000); ok('the sign-in is gone', !existsSync(join(process.env.AIO_MUSE_HOME, '.config', 'muse-cli', 'cookies.txt'))); await js(`localStorage.removeItem('agent')`);
}).finally(() => site.close());
