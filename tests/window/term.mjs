import { execSync } from 'node:child_process'; import { rmSync, existsSync, readFileSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('tes t'), { until, js, id, shot, cdp } = h;
const screen = `(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText ?? '').replace(/\\u00a0/g, ' ')`;
const put = (text) => cdp('Input.insertText', { text });
const hit = async (key, code, vk, modifiers = 0, text) => { const k = { key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) }; await cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...k }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); };
const enter = () => hit('Enter', 'Enter', 13, 0, '\r'), tabs = `document.querySelectorAll('.tab').length`;
const shells = () => Number(execSync(`powershell -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${h.pid}' | ? Name -match '^(pwsh|powershell)').Count"`).toString());
// Tes ini pernah gagal karena ketikannya tidak sampai, tanpa sebab yang tertangkap. Kalau terulang, jejaknya tercetak.
const trace = () => js(`(() => { window.jejak = []; const t0 = performance.now(), log = (x) => jejak.push(((performance.now() - t0) / 1000).toFixed(2) + ' ' + x); for (const k of ['keydown', 'input', 'focusout', 'pointerdown']) addEventListener(k, (e) => log(k + ' ' + (e.data ?? e.key ?? '').toString().slice(0, 24)), true); for (const k of ['focus', 'blur']) addEventListener(k, () => log('jendela ' + k)); const inner = window.__TAURI_INTERNALS__, old = inner.invoke; inner.invoke = (c, a, o) => { if (c === 'write_terminal') log('kirim ' + JSON.stringify(a).slice(0, 90)); return old(c, a, o); }; })()`);
await h.run(async () => { try { await trace(); await steps(); } catch (e) { console.log('JEJAK', await js('JSON.stringify(window.jejak?.slice(-24))')); throw e; } });
async function steps() {
  await hit('`', 'Backquote', 192, 2); await until('panel terbuka dengan prompt di folder sesi', `!${id('terminal')}.hidden && /PS .*tes t>/.test(${screen}.replace(/\\n/g, ''))`, 20000);
  await put('echo ("ha"+"lo é ✓")'); await enter(); await until('perintah jalan, huruf khusus benar', `${screen}.includes('halo é ✓')`);
  await put('git status --short --branch'); await enter(); await until('git di folder yang benar', `${screen}.includes('## main')`); await shot('terminal');
  await put('1..3000 | % { "baris $_" }'); await enter(); await until('keluaran panjang', `/baris 3000\\s/.test(${screen})`, 20000);
  await put('ping -t 127.0.0.1'); await enter(); await until('program berjalan', `/Reply|time/.test(${screen})`); await hit('c', 'KeyC', 67, 2); await until('Ctrl+C menghentikan', `/Control-C|Statistics|statistics/.test(${screen})`);
  await put('cls'); await enter(); await until('layar bersih', `!/baris/.test(${screen})`); await put('echo untuk-devin'); await enter(); await until('teks ada', `(${screen}.match(/untuk-devin/g) ?? []).length === 2`);
  await js(`[...document.querySelectorAll('.terminal-bar button')].find((b) => b.textContent === 'Add to chat').click()`); await until('Add to chat', `${id('input')}.value.includes('untuk-devin') && ${id('input')}.value.startsWith('\`\`\`')`); await js(`(()=>{const i=${id('input')};i.value='';i.dispatchEvent(new Event('input'))})()`);
  await js(`document.querySelector('.terminal-bar [title="New terminal"]').click()`); await until('tab kedua', `${tabs} === 2 && /PS /.test(${screen})`, 20000); await until('fokus di tab kedua', `!!document.activeElement.closest('.screen:not([hidden])')`);
  await put('$host.UI.RawUI.WindowSize.Width'); await enter(); await until('lebar shell sama dengan layar', `/\\n\\s*(8\\d|9\\d|1\\d\\d)\\s*\\n/.test(${screen})`); console.log('     shell hidup:', shells());
  await put('exit'); await enter(); await until('exit menutup tab', `${tabs} === 1`);
  await hit('`', 'Backquote', 192, 2); await until('disembunyikan', `${id('terminal')}.hidden`); await hit('`', 'Backquote', 192, 2); await until('dibuka lagi, isinya masih ada', `!${id('terminal')}.hidden && ${tabs} === 1 && /untuk-devin/.test(${screen})`);
  await js(`document.querySelector('.tab .x').click()`); await until('tab terakhir ditutup, panel tertutup', `${id('terminal')}.hidden && ${tabs} === 0`); await new Promise((r) => setTimeout(r, 800)); const left = shells(); if (left) throw new Error('shell tertinggal: ' + left);
  await hit('`', 'Backquote', 192, 2); await until('terminal baru', `/PS /.test(${screen})`, 20000);
  globalThis.shellPid = execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${h.pid}' | ? Name -match '^(pwsh|powershell)').ProcessId"`).toString().trim();
  process.on('exit', () => { const alive = execSync(`tasklist /FI "PID eq ${globalThis.shellPid}" /NH`).toString().includes('shell'); console.log(alive ? 'GAGAL shell masih hidup' : 'OK   shell ikut berhenti saat aplikasi ditutup'); });
}
