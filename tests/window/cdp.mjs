// Runs all-in-one-code.exe and controls its window through WebView2's debugging port.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export async function launch(exe, folder, dir, env = {}) {
  const port = 9333;
  const app = spawn(exe, [folder], { stdio: 'ignore', env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: dir + '\\wv', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...env } });
  const exited = new Promise((r) => app.on('exit', r));
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    await new Promise((r) => setTimeout(r, 250));
    page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((p) => p.type === 'page')).catch(() => {});
  }
  if (!page) throw new Error('the window did not appear');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = new Map(); const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { wait.get(m.id)(m); wait.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable');
  // The window never really gets the focus, so the app is told otherwise, unless a test says so.
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('readystatechange', () => { const t = window.__TAURI_INTERNALS__; if (document.readyState !== 'interactive' || !t) return; const old = t.invoke; t.invoke = (c, a, o) => (c === 'plugin:window|is_focused' ? Promise.resolve(window.fokusTes ?? true) : old(c, a, o)); });` });
  // In every test: a dialog or menu whose content is wider than itself counts as an error.
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `new MutationObserver((list) => { for (const { addedNodes } of list) for (const box of addedNodes) if (box.matches?.('.dialog, .menu')) setTimeout(() => { if (box.isConnected && box.scrollWidth > box.clientWidth + 1) throw new Error('Too wide for its box: ' + box.innerText.slice(0, 80)); }, 60); }).observe(document, { childList: true, subtree: true })` });
  await cdp('Runtime.evaluate', { expression: `window.dispatchEvent(new PointerEvent('pointermove', { movementX: 5 }))` });
  const js = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception.description);
    return r.result.result.value;
  };
  const until = async (what, expression, ms = 30000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = await js(`document.readyState === 'complete' && !!document.getElementById('input') && (${expression})`); if (v) { console.log('OK  ', what); return v; } await new Promise((r) => setTimeout(r, 150)); }
    throw new Error('FAILED: ' + what + '\n' + (await js('document.body.innerText')).slice(-400));
  };
  const say = async (text) => { await js(`document.getElementById('input').focus()`); await cdp('Input.insertText', { text }); await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); };
  const shot = async (name) => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${dir}\\${name}.png`, Buffer.from(r.result.data, 'base64')); };
  const close = async () => { const t0 = Date.now(); const ask = () => spawn('taskkill', ['/PID', String(app.pid)]), again = setInterval(ask, 1500); ask(); /* Each call closes one window, and a detached panel has a window of its own. */ const t = setTimeout(() => { console.log('FORCED'); app.kill(); }, 8000); const code = await exited; clearTimeout(t); clearInterval(again); ws.close(); return code + ' after ' + (Date.now() - t0) + ' ms'; };
  return { js, until, say, shot, close, errors, pid: app.pid, cdp };
}
