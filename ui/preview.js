// Pratinjau browser di panel kanan. Pengguna dan agent memakai halaman yang sama; satu halaman untuk setiap folder.
import { el } from './render.js';
import { icon } from './icons.js';

const { invoke } = window.__TAURI__.core;
export const TOOLS = ['open_page', 'screenshot', 'read_page', 'click', 'type_text', 'console', 'set_size'];
const PHONE = { width: 390, height: 844 }, SCREEN = { width: 1280, height: 800 }, MAX_READ = 24_000;

/** Alamat yang diketik, dilengkapi seperti di browser. Hanya halaman web. */
export function address(text) {
  const typed = text.trim(), local = /^(localhost|127\.|\[::1\]|[\w-]+\.localhost)([:/]|$)/i.test(typed);
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : /^\d+$/.test(typed) ? `http://localhost:${typed}` : `${local ? 'http' : 'https'}://${typed}`;
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) && u.hostname ? u.href : null; } catch { return null; }
}

/** Halaman di komputer ini sendiri tidak perlu izin. */
export function isLocal(url) {
  try { const { hostname } = new URL(url); return hostname === 'localhost' || hostname.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(hostname) || hostname === '[::1]'; } catch { return false; }
}

// Dijalankan di dunia terpisah di dalam halaman, jadi halamannya tidak bisa mengubahnya.
const READER = `(max) => {
  const seen = globalThis.aioRefs = new Map(), out = []; let n = 0, size = 0;
  const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const clean = (t) => (t ?? '').replace(/\\s+/g, ' ').trim(), push = (t) => { if (size < max) { out.push(t); size += t.length; } };
  const name = (e) => clean(e.ariaLabel || (e.labels?.[0]?.innerText) || e.placeholder || e.title || e.innerText || e.alt || (/^(button|submit|reset)$/.test(e.type) ? e.value : '') || e.name).slice(0, 120);
  const walk = (node) => {
    if (node.nodeType === 3) { const t = clean(node.data); if (t && node.parentElement && shown(node.parentElement)) push(t); return; }
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.tagName)) return;
    const tag = node.tagName.toLowerCase(), acts = node.matches('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[role=switch],[contenteditable=""],[contenteditable=true],[onclick]');
    if (acts && shown(node)) {
      const ref = 'e' + (++n), type = tag === 'input' ? (node.type || 'text') : tag; seen.set(ref, node);
      const secret = node.type === 'password', value = 'value' in node && !/^(button|submit|checkbox|radio)$/.test(node.type) && tag !== 'button' ? ' value=' + JSON.stringify(secret ? (node.value ? '(hidden)' : '') : clean(node.value).slice(0, 120)) : '';
      push('[' + ref + '] ' + (node.role && node.role !== tag ? node.role : type) + ' ' + JSON.stringify(name(node)) + value + (node.checked ? ' checked' : '') + (node.disabled ? ' disabled' : ''));
      return;
    }
    if (/^H[1-6]$/.test(node.tagName) && shown(node)) { push('#'.repeat(+node.tagName[1]) + ' ' + clean(node.innerText)); return; }
    if (tag === 'img' && shown(node) && node.alt) push('(image: ' + clean(node.alt) + ')');
    for (const c of (node.shadowRoot ?? node).childNodes) walk(c);
  };
  walk(document.body ?? document.documentElement);
  return out.join('\\n') + (size >= max ? '\\n(The rest of the page is left out.)' : '');
}`;
const FIND = `(ref) => { const e = globalThis.aioRefs?.get(ref); if (!e?.isConnected) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, tag: e.tagName, disabled: !!e.disabled, name: (e.ariaLabel || e.innerText || e.placeholder || e.name || '').trim().slice(0, 60), options: e.tagName === 'SELECT' ? [...e.options].map((o) => o.text) : null }; }`;
const FILL = `(ref, text) => { const e = globalThis.aioRefs.get(ref); if (e.tagName === 'SELECT') { const o = [...e.options].find((x) => x.text === text || x.value === text); if (!o) return false; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; } e.focus(); if (e.select) e.select(); else getSelection().selectAllChildren(e); return true; }`;

export function previews({ guard, folder, reveal, approve, toChat, addImage, openUrl }) {
  const pages = new Map(), byTarget = new Map(), approved = new Set();
  let link = null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Sambungan ke browser ----

  function connect() {
    link ??= (async () => {
      const socket = new WebSocket(await invoke('start_preview')), waiting = new Map();
      let id = 0;
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject('The preview browser did not answer.'); });
      socket.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.reject(m.error.message); else w?.resolve(m.result); } else heard(m);
      };
      socket.onclose = () => { link = null; byTarget.clear(); for (const w of waiting.values()) w.reject('The preview browser closed.'); for (const p of pages.values()) { p.session = p.target = p.world = null; p.casting = false; } };
      const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
      await send('Target.setDiscoverTargets', { discover: true });
      // Unduhan dari halaman uji tidak boleh diam-diam masuk ke komputer.
      await send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
      return send;
    })().catch((e) => { link = null; throw e; });
    return link;
  }

  const of = (session) => [...pages.values()].find((p) => p.session === session);
  function heard({ method, params, sessionId }) {
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      // Tautan yang membuka jendela baru dibuka di halaman yang sama.
      const { targetId, openerId, url } = params.targetInfo, p = byTarget.get(openerId);
      if (p && url && url !== 'about:blank') { byTarget.delete(openerId); link.then((send) => send('Target.closeTarget', { targetId })).catch(() => {}).then(() => { byTarget.set(openerId, p); return go(p, url); }).catch(() => {}); }
      return;
    }
    const p = of(sessionId);
    if (!p) return;
    if (method === 'Page.screencastFrame') { p.picture.src = `data:image/jpeg;base64,${params.data}`; p.hint.hidden = true; tell(p, 'Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {}); }
    if (method === 'Page.frameNavigated' && !params.frame.parentId) { p.url = params.frame.url; p.world = null; p.logs = []; drawBar(p); }
    if (method === 'Page.navigatedWithinDocument') { p.url = params.url; drawBar(p); }
    if (method === 'Page.loadEventFired') { p.loaded?.(); p.loaded = null; }
    if (method === 'Page.javascriptDialogOpening') { note(p, 'dialog', `${params.type}: ${params.message}`); tell(p, 'Page.handleJavaScriptDialog', { accept: params.type !== 'confirm' && params.type !== 'prompt' }).catch(() => {}); }
    if (method === 'Runtime.consoleAPICalled') note(p, params.type, params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
    if (method === 'Runtime.exceptionThrown') note(p, 'error', params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Log.entryAdded' && params.entry.level === 'error') note(p, 'error', `${params.entry.text}${params.entry.url ? ` (${params.entry.url})` : ''}`);
  }
  function note(p, kind, text) { p.logs.push({ kind, text: String(text).slice(0, 1500) }); if (p.logs.length > 200) p.logs.shift(); if (kind === 'error') drawBar(p); }

  // ---- Halaman ----

  const tell = async (p, method, params) => (await connect())(method, params, p.session);
  function pageOf(cwd) {
    const key = cwd.toLowerCase();
    let p = pages.get(key);
    if (!p) { p = { key, url: '', logs: [], phone: false, size: SCREEN, session: null, target: null, world: null, casting: false, loaded: null, opening: null }; build(p); pages.set(key, p); }
    return p;
  }

  function ensure(p) {
    if (p.session) return;
    p.opening ??= (async () => {
      const send = await connect();
      p.target = (await send('Target.createTarget', { url: 'about:blank' })).targetId;
      byTarget.set(p.target, p);
      p.session = (await send('Target.attachToTarget', { targetId: p.target, flatten: true })).sessionId;
      for (const domain of ['Page', 'Runtime', 'Log']) await tell(p, `${domain}.enable`);
      await fit(p);
    })().finally(() => { p.opening = null; });
    return p.opening;
  }

  async function fit(p) {
    const box = p.stage.getBoundingClientRect(), seen = box.width > 50 && box.height > 50;
    p.size = p.phone ? PHONE : seen ? { width: Math.max(480, Math.round(box.width)), height: Math.round(box.height * Math.max(1, 480 / box.width)) } : SCREEN;
    p.picture.style.aspectRatio = `${p.size.width} / ${p.size.height}`;
    if (!p.session) return;
    await tell(p, 'Emulation.setDeviceMetricsOverride', { ...p.size, deviceScaleFactor: seen ? devicePixelRatio : 1, mobile: p.phone });
    if (p.casting) { p.casting = false; await cast(p, true); }
  }

  /** Gambarnya hanya dikirim selama panelnya terlihat. */
  async function cast(p, on) {
    if (p.casting === on || !p.session) return;
    p.casting = on;
    await tell(p, on ? 'Page.startScreencast' : 'Page.stopScreencast', on ? { format: 'jpeg', quality: 80, maxWidth: Math.round(p.size.width * devicePixelRatio), maxHeight: Math.round(p.size.height * devicePixelRatio) } : {});
  }

  async function go(p, url) {
    await ensure(p);
    await cast(p, showing(p));
    const loaded = new Promise((r) => { p.loaded = r; });
    p.logs = [];
    const { errorText } = await tell(p, 'Page.navigate', { url });
    if (errorText && errorText !== 'net::ERR_ABORTED') throw `${url} could not be opened: ${errorText.replace('net::ERR_', '').replaceAll('_', ' ').toLowerCase()}.`;
    await Promise.race([loaded, wait(15_000)]);
    await wait(250);
  }

  async function run(p, code, ...args) {
    if (!p.world) {
      const { frameTree } = await tell(p, 'Page.getFrameTree');
      p.world = (await tell(p, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'aio' })).executionContextId;
    }
    const { result, exceptionDetails } = await tell(p, 'Runtime.evaluate', { contextId: p.world, returnByValue: true, expression: `(${code})(...${JSON.stringify(args)})` });
    if (exceptionDetails) throw exceptionDetails.exception?.description ?? exceptionDetails.text;
    return result.value;
  }

  const mouse = (p, type, x, y, more = {}) => tell(p, 'Input.dispatchMouseEvent', { type, x, y, ...more });
  async function press(p, x, y) { await mouse(p, 'mouseMoved', x, y); for (const type of ['mousePressed', 'mouseReleased']) await mouse(p, type, x, y, { button: 'left', clickCount: 1 }); }
  async function hit(p, key, code, vk, text) { await tell(p, 'Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, text }); await tell(p, 'Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); }
  const capture = async (p) => (await tell(p, 'Page.captureScreenshot', { format: 'jpeg', quality: 80 })).data;

  // ---- Panel ----

  const showing = (p) => p.node.isConnected && p.node.offsetParent !== null;
  function build(p) {
    const tool = (name, title, onclick) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick }, icon(name));
    p.field = el('input', { type: 'text', ariaLabel: 'Address', placeholder: 'localhost:3000', spellcheck: false });
    p.errors = el('button', { type: 'button', className: 'page-errors', title: 'Put the errors in your message', hidden: true, onclick: () => toChat(`The preview at ${p.url} shows these errors:\n\`\`\`\n${p.logs.filter((x) => x.kind === 'error').slice(-10).map((x) => x.text).join('\n')}\n\`\`\`\n`) });
    p.device = tool('phone', 'Phone size', () => guard(async () => { p.phone = !p.phone; p.device.ariaPressed = String(p.phone); await fit(p); }));
    const form = el('form', { className: 'page-bar', onsubmit: (e) => { e.preventDefault(); const url = address(p.field.value); guard(async () => { if (!url) throw 'Type a web address, such as localhost:3000.'; await go(p, url); }); p.picture.parentNode.focus(); } },
      tool('back', 'Back', () => guard(async () => { if (!p.session) return; const { currentIndex, entries } = await tell(p, 'Page.getNavigationHistory'); if (currentIndex > 1) await tell(p, 'Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id }); })),
      tool('reload', 'Reload', () => guard(async () => { if (p.url) await go(p, p.url); })), p.field, p.errors, p.device,
      tool('camera', 'Add a screenshot to your message', () => guard(async () => { if (!p.url) throw 'Open a page first.'; addImage({ name: 'preview.jpg', mimeType: 'image/jpeg', data: await capture(p) }); })),
      tool('external', 'Open in your browser', () => { if (p.url) guard(() => openUrl(p.url)); }));
    p.picture = el('img', { alt: '', draggable: false });
    p.hint = el('p', { className: 'note', textContent: 'Type the address of your dev server, or ask the agent to open it.' });
    p.stage = el('div', { className: 'stage', tabIndex: 0, ariaLabel: 'Page' }, p.picture, p.hint);
    p.node = el('div', { className: 'preview' }, form, p.stage);

    const at = (e) => { const r = p.picture.getBoundingClientRect(); return [((e.clientX - r.x) / r.width) * p.size.width, ((e.clientY - r.y) / r.height) * p.size.height]; };
    const keys = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0), button = (e) => ['left', 'middle', 'right'][e.button] ?? 'none';
    const quietly = (work) => { if (p.session && p.url) work().catch(() => {}); };
    let moved = 0;
    p.picture.onpointerdown = (e) => { e.preventDefault(); p.stage.focus(); p.picture.setPointerCapture(e.pointerId); quietly(() => mouse(p, 'mousePressed', ...at(e), { button: button(e), clickCount: e.detail || 1, modifiers: keys(e) })); };
    p.picture.onpointerup = (e) => quietly(() => mouse(p, 'mouseReleased', ...at(e), { button: button(e), clickCount: e.detail || 1, modifiers: keys(e) }));
    p.picture.onpointermove = (e) => { if (Date.now() - moved < 30) return; moved = Date.now(); quietly(() => mouse(p, 'mouseMoved', ...at(e), { button: e.buttons & 1 ? 'left' : 'none', buttons: e.buttons, modifiers: keys(e) })); };
    p.stage.oncontextmenu = (e) => e.preventDefault();
    p.stage.addEventListener('wheel', (e) => { e.preventDefault(); quietly(() => mouse(p, 'mouseWheel', ...at(e), { deltaX: e.deltaX, deltaY: e.deltaY })); }, { passive: false });
    p.stage.onkeydown = p.stage.onkeyup = (e) => {
      // Pintasan aplikasi tidak boleh ikut jalan selama mengetik di halaman.
      e.stopPropagation();
      e.preventDefault();
      if (e.ctrlKey && e.key.toLowerCase() === 'v') { if (e.type === 'keydown') navigator.clipboard.readText().then((text) => quietly(() => tell(p, 'Input.insertText', { text }))).catch(() => {}); return; }
      const text = e.type === 'keydown' && !e.ctrlKey && !e.altKey ? (e.key.length === 1 ? e.key : e.key === 'Enter' ? '\r' : undefined) : undefined;
      quietly(() => tell(p, 'Input.dispatchKeyEvent', { type: e.type === 'keyup' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', key: e.key, code: e.code, windowsVirtualKeyCode: e.keyCode, modifiers: keys(e), text }));
    };
    let timer = null;
    new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => { if (showing(p) && !p.phone) fit(p).catch(() => {}); }, 200); }).observe(p.stage);
    new IntersectionObserver(() => { if (p.session) cast(p, showing(p)).catch(() => {}); }).observe(p.node);
  }
  function drawBar(p) {
    if (document.activeElement !== p.field) p.field.value = p.url === 'about:blank' ? '' : p.url;
    const n = p.logs.filter((x) => x.kind === 'error').length;
    p.errors.hidden = !n;
    p.errors.textContent = `${n} error${n === 1 ? '' : 's'}`;
  }

  // ---- Alat untuk agent ----

  /** Situs di luar komputer ini hanya boleh dipakai agent setelah pengguna setuju, satu kali per situs. */
  async function permit(p, url) {
    if (!url || url === 'about:blank' || isLocal(url)) return;
    const { host } = new URL(url), key = `${p.key}|${host}`;
    if (approved.has(key)) return;
    if (!await approve(p.key, host)) throw `The user did not allow ${host} in the preview.`;
    approved.add(key);
  }

  const text = (value) => ({ content: [{ type: 'text', text: value }] });
  const where = (p) => `Page: ${p.url}`;
  async function use(cwd, tool, args) {
    const p = pageOf(cwd);
    if (tool === 'open_page') {
      const url = address(String(args.url ?? ''));
      if (!url) throw 'Only http and https addresses can be opened.';
      await permit(p, url);
      reveal(cwd);
      await wait(150);
      await go(p, url);
      await permit(p, p.url);
      const bad = p.logs.filter((x) => x.kind === 'error').length;
      return text(`Opened. ${where(p)}${bad ? `\n${bad} console error(s); use console to read them.` : ''}`);
    }
    if (tool === 'set_size') { p.phone = args.size === 'phone'; p.device.ariaPressed = String(p.phone); await fit(p); return text(`The page is now ${p.size.width}×${p.size.height}.`); }
    if (!p.session || !p.url || p.url === 'about:blank') throw 'No page is open. Use open_page first.';
    await permit(p, p.url);
    if (tool === 'screenshot') return { content: [{ type: 'image', mimeType: 'image/jpeg', data: await capture(p) }, { type: 'text', text: where(p) }] };
    if (tool === 'read_page') return text(`${where(p)}\n\n${await run(p, READER, MAX_READ)}`);
    if (tool === 'console') return text(p.logs.length ? p.logs.slice(-60).map((x) => `[${x.kind}] ${x.text}`).join('\n') : 'The console is empty.');
    const found = await run(p, FIND, String(args.ref));
    if (!found) throw `There is no element ${args.ref}. The page may have changed; use read_page again.`;
    if (found.disabled) throw `“${found.name}” is disabled.`;
    if (tool === 'click') { await press(p, found.x, found.y); await wait(500); return text(`Clicked “${found.name}”. ${where(p)}`); }
    if (tool === 'type_text') {
      if (!found.options) await press(p, found.x, found.y);
      if (!await run(p, FILL, String(args.ref), String(args.text))) throw `Choose one of: ${found.options.join(', ')}`;
      if (!found.options) { if (args.text) await tell(p, 'Input.insertText', { text: String(args.text) }); else await hit(p, 'Delete', 'Delete', 46); }
      if (args.submit) await hit(p, 'Enter', 'Enter', 13, '\r');
      await wait(args.submit ? 700 : 150);
      return text(`${found.options ? 'Chosen' : 'Typed'}. ${where(p)}`);
    }
    throw `Unknown tool: ${tool}`;
  }

  return {
    /** Tab untuk panel kanan. */
    tab(cwd) { const p = pageOf(cwd); return { node: p.node, refresh: () => { if (p.session) cast(p, true).catch(() => {}); } }; },
    async answer({ id, folder: cwd, tool, args }) {
      const result = await use(cwd, tool, args ?? {}).catch((e) => ({ content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true }));
      invoke('preview_reply', { id, result });
    },
    open: (url) => guard(async () => { const cwd = folder(); reveal(cwd); await go(pageOf(cwd), url); }),
  };
}
