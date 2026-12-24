// Computer use with the real Windows, on a small application of our own that stays outside the screen.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync } from 'node:fs';
import { connect, disconnect, start } from './lib.mjs';

const target = `${process.argv[3]}\\aio-target.exe`; execFileSync(`${process.env.SystemRoot}\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe`, ['/nologo', '/target:winexe', `/out:${target}`, `${import.meta.dirname}\\..\\target.cs`], { stdio: 'pipe' });
const app = spawn(target, ['one'], { stdio: 'ignore' });
for (const file of [process.env.FAKE_DEVIN_STATE, process.env.FAKE_CLAUDE_STATE]) rmSync(file, { force: true });
const h = await start('test computer'), { until, js, id, key, type, idle, click } = h, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (name, yes, info = '') => { if (!yes) throw new Error(`FAILED: ${name} ${info}`); console.log('OK  ', name); };
const dialog = `(document.querySelector('.dialog')?.innerText ?? '')`, submit = () => js(`document.querySelector('.dialog [type=submit]').click()`), ready = `!${id('input')}.disabled && !!document.querySelector('#options .model') && document.querySelector('#mode button')?.disabled === false`;
const session = async (text) => { await click('#new'); await until('new session', `${ready} && ${id('title')}.textContent === 'New session'`); await type(text); await key('Enter'); await until('running', `${idle} && ${h.text}.includes('${text}')`); await sleep(200); return Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((s) => s.title === text).servers.find((x) => x.name === 'computer'); };
await h.run(async () => {
  try {
    await js(`['panel', 'saved', 'agent', 'only', 'computer'].forEach((k) => localStorage.removeItem(k)); location.reload()`); await sleep(1000); await until('ready', ready); ok('off unless the user turns it on', !await session('without'));
    await js(`localStorage.setItem('computer', 'true'); location.reload()`); await sleep(1000); await until('ready', ready); const saved = await session('with'); ok('offered once it is on', saved); const use = connect({ ...saved, env: Object.fromEntries(saved.env.map((e) => [e.name, e.value])) });
    let r = await use('windows', {}); const window = Number(r.text.match(/id (\d+): aio-target \(not approved yet\)/)?.[1]); ok('listed without its title', window && !/Target one/.test(r.text), r.text); ok('this app cannot be used', !/all-in-one-code|aio-test(?! )[^\n]*approved/.test(r.text));
    let asked = use('read', { window }); await until('the user is asked', `/Let Devin use aio-target\\?[^]*Target one/.test(${dialog})`); await h.shot('computer'); await js(`[...document.querySelectorAll('.dialog [type=button]')].at(-1).click()`); r = await asked; ok('declined', r.bad && /did not allow/.test(r.text));
    asked = use('read', { window }); await until('asked again', `!!${dialog}`); await submit(); r = await asked; const ref = (label) => r.text.match(new RegExp(`\\[(e\\d+)\\][^\\n]*${label}`))?.[1]; ok('window read', /field "Name"/.test(r.text) && /button "Greet"/.test(r.text) && /button "Unavailable" disabled/.test(r.text) && /text: Waiting/.test(r.text), r.text); ok('passwords stay hidden', !/hidden-value/.test(r.text) && /password, hidden/.test(r.text)); await until('shown in the title bar', `${id('using')}.innerText.trim() === 'aio-target'`);
    const [name, secret, agree, greet, off] = ['"Name"', '"Secret"', '"Agree"', '"Greet"', '"Unavailable"'].map(ref);
    ok('typed without taking the keyboard', !(await use('type_text', { window, ref: name, text: 'Alex é 日本' })).bad); await use('click', { window, ref: agree }); await use('click', { window, ref: greet }); r = await use('read', { window }); ok('pressed without taking the mouse', /Hello Alex é 日本, agreed/.test(r.text) && /checkbox "Agree" checked/.test(r.text), r.text);
    ok('password field refused', /password field/.test((await use('type_text', { window, ref: secret, text: 'x' })).text)); ok('disabled button refused', /disabled/.test((await use('click', { window, ref: off })).text)); ok('unknown element refused', /no element e999/.test((await use('click', { window, ref: 'e999' })).text)); ok('dangerous shortcut refused', /Windows key/.test((await use('press_keys', { window, keys: 'win+r' })).text)); ok('gone window refused', /window is gone/.test((await use('read', { window: 5 })).text));
    r = await use('screenshot', { window }); ok('picture of that window only', /Window: Target one \(\d{3}×\d{3}\)/.test(r.text) && !r.bad, r.text);
    // Real mouse and keyboard need a window on the screen, which would disturb whoever is working: only with ON_SCREEN=1.
    if (process.env.ON_SCREEN) {
      app.kill(); await sleep(500); const shown = spawn(target, ['two', '200'], { stdio: 'ignore' }); await sleep(1200);
      try {
        const two = Number((await use('windows', {})).text.match(/id (\d+): aio-target, “Target two”/)?.[1]); const label = async () => (await use('read', { window: two })).text.match(/text: (.*)/)?.[1];
        await use('screenshot', { window: two }); r = await use('click', { window: two, x: 60, y: 62 }); ok('real click', !r.bad, r.text); r = await use('type_text', { window: two, text: 'Anna 日本' }); ok('real typing', !r.bad, r.text); r = await use('click', { window: two, x: 60, y: 152 }); ok('button by its place in the picture', /Hello Anna 日本/.test(await label()), `${r.text} ${await label()}`);
        r = await use('press_keys', { window: two, keys: 'ctrl+g' }); ok('real shortcut', await label() === 'Shortcut', `${r.text} ${await label()}`); r = await use('scroll', { window: two, direction: 'down', amount: 2 }); ok('real scrolling', /Wheel -/.test(await label()), `${r.text} ${await label()}`);
      } finally { shown.kill(); }
    }
    app.kill(); disconnect();
  } finally { app.kill(); await js(`localStorage.removeItem('computer')`); }
});
