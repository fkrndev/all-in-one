import { execSync } from 'node:child_process'; import { rmSync, existsSync, readFileSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test t'), { until, js, id, shot, cdp } = h;
const ok = (name, yes) => { if (!yes) throw new Error(`FAILED: ${name}`); console.log('OK  ', name); };
const screen = `(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText ?? '').replace(/\\u00a0/g, ' ')`;
const put = (text) => cdp('Input.insertText', { text });
const hit = async (key, code, vk, modifiers = 0, text) => { const k = { key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) }; await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...k }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); };
const enter = () => hit('Enter', 'Enter', 13, 0, '\r'), tabs = `document.querySelectorAll('.tab').length`;
const shells = () => Number(execSync(`powershell -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${h.pid}' | ? Name -match '^(pwsh|powershell)').Count"`).toString());
// This test once failed because typed text did not arrive, for no cause that could be caught. If it happens again, a trace is printed.
const trace = () => js(`(() => { window.trace = []; const t0 = performance.now(), log = (x) => trace.push(((performance.now() - t0) / 1000).toFixed(2) + ' ' + x); for (const k of ['keydown', 'input', 'focusout', 'pointerdown']) addEventListener(k, (e) => log(k + ' ' + (e.data ?? e.key ?? '').toString().slice(0, 24)), true); for (const k of ['focus', 'blur']) addEventListener(k, () => log('window ' + k)); const inner = window.__TAURI_INTERNALS__, old = inner.invoke; inner.invoke = (c, a, o) => { if (c === 'write_terminal') log('send ' + JSON.stringify(a).slice(0, 90)); return old(c, a, o); }; })()`);
await h.run(async () => { try { await trace(); await steps(); } catch (e) { console.log('TRACE', await js('JSON.stringify(window.trace?.slice(-24))')); throw e; } });
async function steps() {
  // A command in an answer runs with one click; other code has no such button.
  await js(`${id('input')}.focus()`); await put('look\n\n```powershell\necho ("ki"+"wi")\n```\n\n```json\n{}\n```'); await enter(); const runs = `document.querySelectorAll('#scroll .agent .run-code')`; await until('a run button on the command only', `${runs}.length === 1 && document.querySelectorAll('#scroll .agent .copy').length === 2 && ${h.idle}`, 15000); ok('not in the user\'s own message', await js(`[...document.querySelectorAll('#scroll .user .run-code')].every((b) => getComputedStyle(b).display === 'none')`));
  await js(`${runs}[0].scrollIntoView({ block: 'center' })`); await shot('run-button'); await js(`${runs}[0].click()`); await until('it runs in the terminal', `!${id('terminal')}.hidden && /^kiwi$/m.test(${screen})`, 25000); await shot('run'); await js(`document.querySelector('#terminal .tab .x').click()`); await until('closed again', `${id('terminal')}.hidden`);
  await hit('`', 'Backquote', 192, 2); await until('the panel opens with a prompt in the session\'s folder', `!${id('terminal')}.hidden && /PS .*test t>/.test(${screen}.replace(/\\n/g, ''))`, 20000);
  await put('echo ("hel"+"lo é ✓")'); await enter(); await until('the command runs, special characters are right', `${screen}.includes('hello é ✓')`);
  await put('git status --short --branch'); await enter(); await until('git in the right folder', `${screen}.includes('## main')`); await shot('terminal');
  await put('1..3000 | % { "line $_" }'); await enter(); await until('long output', `/line 3000\\s/.test(${screen})`, 20000);
  await put('ping -t 127.0.0.1'); await enter(); await until('program running', `/Reply|time/.test(${screen})`); await hit('c', 'KeyC', 67, 2); await until('Ctrl+C stops it', `/Control-C|Statistics|statistics/.test(${screen})`);
  await put('cls'); await enter(); await until('clean screen', `!/line/.test(${screen})`); await put('echo for-devin'); await enter(); await until('the text is there', `(${screen}.match(/for-devin/g) ?? []).length === 2`);
  await js(`[...document.querySelectorAll('.terminal-bar button')].find((b) => b.textContent === 'Add to chat').click()`); await until('Add to chat', `${id('input')}.value.includes('for-devin') && ${id('input')}.value.startsWith('\`\`\`')`); await js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`);
  await js(`document.querySelector('.terminal-bar [title="New terminal"]').click()`); await until('second tab', `${tabs} === 2 && /PS /.test(${screen})`, 20000); await until('focus in the second tab', `!!document.activeElement.closest('.screen:not([hidden])')`);
  await put('$host.UI.RawUI.WindowSize.Width'); await enter(); await until('the shell is as wide as the screen', `/\\n\\s*(8\\d|9\\d|1\\d\\d)\\s*\\n/.test(${screen})`); console.log('     live shells:', shells());
  await put('exit'); await enter(); await until('exit closes the tab', `${tabs} === 1`);
  await hit('`', 'Backquote', 192, 2); await until('hidden', `${id('terminal')}.hidden`); await hit('`', 'Backquote', 192, 2); await until('opened again, its content is still there', `!${id('terminal')}.hidden && ${tabs} === 1 && /for-devin/.test(${screen})`);
  await js(`document.querySelector('.tab .x').click()`); await until('the last tab closed, the panel closed', `${id('terminal')}.hidden && ${tabs} === 0`); await new Promise((r) => setTimeout(r, 800)); const left = shells(); if (left) throw new Error('shells left behind: ' + left);
  await hit('`', 'Backquote', 192, 2); await until('new terminal', `/PS /.test(${screen})`, 20000);
  globalThis.shellPid = execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${h.pid}' | ? Name -match '^(pwsh|powershell)').ProcessId"`).toString().trim();
  process.on('exit', () => { const alive = execSync(`tasklist /FI "PID eq ${globalThis.shellPid}" /NH`).toString().includes('shell'); console.log(alive ? 'FAILED shell still live' : 'OK   shell along stop when app closed'); });
}
