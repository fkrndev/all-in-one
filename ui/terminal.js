// The terminal panel at the bottom: one group of tabs for every project folder.
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { el } from './render.js';
import { clipboard } from './ui.js';
import { icon } from './icons.js';

const { invoke, Channel } = window.__TAURI__.core;

/**
 * Windows translates characters outside ASCII into Alt+digits and sometimes drops them, for example "✓".
 * The win32 input mode sends the character directly: down and then up, for every UTF-16 unit.
 */
const direct = (data) => data.replace(/[^\x00-\x7f]/g, (c) => { const u = c.charCodeAt(0); return `\x1b[0;0;${u};1;0;1_\x1b[0;0;${u};0;0;1_`; });

export function terminals({ panel, folder, guard, addToChat, visible }) {
  const tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { className: 'screens' }), grip = el('div', { className: 'grip' });
  const button = (name, title, onclick) => el('button', { className: 'tool-button', title, ariaLabel: title, onclick }, icon(name));
  panel.append(grip, el('div', { className: 'terminal-bar' }, tabs,
    button('plus', 'New terminal', () => guard(() => open())), el('span', { className: 'space' }),
    el('button', { textContent: 'Add to chat', title: 'Put the selected text, or the last lines, in your message', onclick: quote }),
    button('close', 'Hide terminal (Ctrl+`)', () => toggle(false))), body);

  let all = [], count = 0;
  const active = new Map();
  const key = () => folder()?.toLowerCase();
  const here = () => all.filter((t) => t.key === key());
  const now = () => active.get(key());

  function theme() {
    const { color, backgroundColor } = getComputedStyle(document.body);
    return { foreground: color, background: backgroundColor, cursor: color, cursorAccent: backgroundColor, selectionBackground: '#4a90d966' };
  }

  async function open(command) {
    const cwd = folder();
    if (!cwd) return;
    const term = new Terminal({ fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace', fontSize: 14, scrollback: 5000, cursorBlink: true, theme: theme(), windowsPty: { backend: 'conpty' } });
    const fit = new FitAddon(), node = el('div', { className: 'screen' });
    const t = { id: null, key: cwd.toLowerCase(), number: ++count, term, fit, node, ended: false, typed: command ? `${command}\r` : '', sending: false };
    term.loadAddon(fit);
    body.append(node);
    all.push(t);
    active.set(t.key, t);
    draw();
    term.open(node);
    fit.fit();
    term.attachCustomKeyEventHandler((e) => {
      const letter = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey) return true;
      if (e.key === '`') return false;
      // Pasting goes through the browser's own event; Ctrl+C only copies when text is selected.
      if (letter === 'v') return false;
      if (letter === 'c' && (e.shiftKey || term.hasSelection())) {
        if (e.type === 'keydown') { e.preventDefault(); clipboard().writeText(term.getSelection()); term.clearSelection(); }
        return false;
      }
      return true;
    });
    term.onData((data) => { if (t.ended) return close(t); t.typed += direct(data); send(t); });
    term.onResize(({ cols, rows }) => { if (t.id !== null) invoke('resize_terminal', { id: t.id, cols, rows }); });
    const output = new Channel();
    output.onmessage = (data) => {
      const bytes = new Uint8Array(data);
      term.write(bytes, () => { if (t.id !== null) invoke('terminal_drawn', { id: t.id, bytes: bytes.length }); });
    };
    try {
      t.id = await invoke('open_terminal', { cwd, cols: term.cols, rows: term.rows, output });
    } catch (error) { close(t); throw error; }
    if (!all.includes(t)) return invoke('close_terminal', { id: t.id });
    fit.fit();
    send(t);
    if (now() === t) term.focus();
  }

  /** Sends what is typed one after another, so the order cannot get mixed up. */
  async function send(t) {
    if (t.sending || t.id === null) return;
    t.sending = true;
    while (t.typed) {
      const data = t.typed;
      t.typed = '';
      await invoke('write_terminal', { id: t.id, data }).catch(() => {});
    }
    t.sending = false;
  }

  function close(t) {
    if (!all.includes(t)) return;
    if (t.id !== null && !t.ended) invoke('close_terminal', { id: t.id });
    all = all.filter((x) => x !== t);
    t.term.dispose();
    t.node.remove();
    if (active.get(t.key) === t) active.set(t.key, all.findLast((x) => x.key === t.key));
    if (t.key === key() && !here().length) toggle(false);
    draw();
  }

  function ended(id, code) {
    const t = all.find((x) => x.id === id);
    if (!t) return;
    t.ended = true;
    if (code === 0) return close(t);
    t.term.write(`\r\n\x1b[2m[exited with code ${code}, press any key to close]\x1b[0m`);
  }

  function draw() {
    const mine = here(), shown = now();
    tabs.replaceChildren(...mine.map((t, i) => el('div', { className: `tab ${t === shown ? 'on' : ''}` },
      el('button', { role: 'tab', ariaSelected: String(t === shown), textContent: mine.length > 1 ? `Terminal ${i + 1}` : 'Terminal', onclick: () => { active.set(t.key, t); draw(); t.term.focus(); } }),
      el('button', { className: 'x', title: 'Close terminal', ariaLabel: 'Close terminal', onclick: () => close(t) }, icon('close')))));
    for (const t of all) t.node.hidden = t !== shown;
    resize();
  }

  let planned = false;
  function resize() {
    if (planned) return;
    planned = true;
    requestAnimationFrame(() => { planned = false; const t = now(); if (t && !panel.hidden && t.node.clientHeight > 20) t.fit.fit(); });
  }
  new ResizeObserver(resize).observe(body);
  const recolor = () => { for (const t of all) t.term.options.theme = theme(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolor);

  function toggle(show = panel.hidden) {
    if (show && !folder()) return;
    panel.hidden = !show;
    visible(show);
    if (show) { lastKey = null; sync(); now()?.term.focus(); }
  }

  let lastKey = null;
  /** Called when the folder may have changed; the open panel always holds that folder's terminals. */
  function sync() {
    const k = key();
    if (panel.hidden || !k) return;
    if (!here().length) { lastKey = k; return guard(() => open()); }
    if (k !== lastKey) { lastKey = k; draw(); }
    if (document.activeElement === document.body) now().term.focus();
  }

  function quote() {
    const t = now();
    if (!t) return;
    let text = t.term.getSelection();
    if (!text) {
      const buffer = t.term.buffer.active, lines = [];
      for (let i = 0; i < buffer.length; i++) {
        const line = buffer.getLine(i), part = line.translateToString(true);
        if (line.isWrapped && lines.length) lines.push(lines.pop() + part); else lines.push(part);
      }
      text = lines.join('\n').trimEnd().split('\n').slice(-40).join('\n');
    }
    if (text.trim()) addToChat(`\`\`\`\n${text.trimEnd()}\n\`\`\`\n`);
  }

  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    const from = e.clientY, height = panel.offsetHeight;
    grip.onpointermove = (m) => setHeight(height + from - m.clientY);
    grip.onpointerup = () => { grip.onpointermove = null; localStorage.setItem('terminal-height', panel.offsetHeight); };
  };
  const setHeight = (value) => { panel.style.height = `${Math.max(120, Math.min(value, panel.parentNode.clientHeight * 0.75))}px`; };
  panel.style.height = `${Number(localStorage.getItem('terminal-height')) || 280}px`;

  /** Opens a new tab that runs one command right away. */
  function run(command) {
    if (!folder()) return;
    panel.hidden = false;
    visible(true);
    lastKey = key();
    return guard(() => open(command));
  }

  /** The last lines of the terminal the user has in front in a folder, or null. */
  function read(cwd, count) {
    const k = cwd.toLowerCase(), t = active.get(k) ?? all.findLast((x) => x.key === k);
    if (!t) return null;
    const buffer = t.term.buffer.active, lines = [];
    for (let i = 0; i < buffer.length; i++) { const line = buffer.getLine(i), part = line.translateToString(true); if (line.isWrapped && lines.length) lines.push(lines.pop() + part); else lines.push(part); }
    return lines.join('\n').trimEnd().split('\n').slice(-count).join('\n');
  }

  return { toggle, sync, ended, run, read, recolor };
}
