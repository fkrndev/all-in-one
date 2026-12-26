// The terminal panel at the bottom: one group of tabs for every project folder.
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { el } from './render.js';
import { clipboard, menu } from './ui.js';
import { elapsed } from './summary.js';
import { icon } from './icons.js';

const { invoke, Channel } = window.__TAURI__.core;

/**
 * Windows translates characters outside ASCII into Alt+digits and sometimes drops them, for example "✓".
 * The win32 input mode sends the character directly: down and then up, for every UTF-16 unit.
 */
const direct = (data) => data.replace(/[^\x00-\x7f]/g, (c) => { const u = c.charCodeAt(0); return `\x1b[0;0;${u};1;0;1_\x1b[0;0;${u};0;0;1_`; });

/** Web addresses in a line: `{ url, from, to }`, without the punctuation of the sentence around them. */
export function links(text) {
  const count = (s, x) => s.split(x).length - 1;
  return [...text.matchAll(/https?:\/\/[^\s"'<>`|]+/g)].map((m) => {
    let url = m[0];
    for (;;) { const last = url.at(-1), open = { ')': '(', ']': '[', '}': '{' }[last]; if (/[.,;:!?]/.test(last) || (open && count(url, last) > count(url, open))) url = url.slice(0, -1); else break; }
    return { url, from: m.index, to: m.index + url.length };
  });
}
/** Where `words` are in `lines`, without regard to case: `[line, column]`. */
export function matches(lines, words) {
  const out = [], find = words.toLowerCase();
  if (find) lines.forEach((line, i) => { const text = line.toLowerCase(); for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length)) out.push([i, at]); });
  return out;
}
const decode = (data) => { try { return new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))).trim(); } catch { return ''; } };

export function terminals({ panel, folder, guard, addToChat, visible, openUrl }) {
  const tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { className: 'screens' }), grip = el('div', { className: 'grip' });
  const button = (name, title, onclick) => el('button', { className: 'tool-button', title, ariaLabel: title, onclick }, icon(name));
  /** Which shell new terminals use, and one beside the other. */
  const choose = button('down', 'Choose a shell, or split', () => guard(async () => {
    const known = await invoke('terminal_shells'), usual = known.some(([id]) => id === localStorage.getItem('shell')) ? localStorage.getItem('shell') : known[0][0];
    menu(choose, [{ label: 'Split', detail: 'A second terminal beside this one', run: () => guard(split) }, '-',
      ...known.map(([id, name]) => ({ label: name, checked: id === usual, hint: 'Opens it, and uses it for new terminals', run: () => { localStorage.setItem('shell', id); guard(() => open()); } }))]);
  }));
  panel.append(grip, el('div', { className: 'terminal-bar' }, tabs,
    button('plus', 'New terminal', () => guard(() => open())), choose, el('span', { className: 'space' }),
    el('button', { textContent: 'Add to chat', title: 'Put the selected text, or the last lines, in your message', onclick: quote }),
    button('search', 'Find in the terminal (Ctrl+F)', () => finder(true)), button('close', 'Hide terminal (Ctrl+`)', () => toggle(false))), body);

  let all = [], count = 0;
  const active = new Map();
  const key = () => folder()?.toLowerCase();
  const here = () => all.filter((t) => t.key === key());
  const now = () => active.get(key());
  /** Two terminals next to each other, as long as one of them is in front. */
  let pairs = [];
  const seen = () => { const t = now(); return pairs.find((p) => p.includes(t)) ?? (t ? [t] : []); };
  async function split() {
    const left = now();
    if (!left) return open();
    pairs = pairs.filter((p) => !p.includes(left));
    await open(undefined, left);
  }

  function theme() {
    const { color, backgroundColor } = getComputedStyle(document.body);
    return { foreground: color, background: '#00000000', cursor: color, cursorAccent: backgroundColor, selectionBackground: '#4a90d966' };
  }

  async function open(command, beside = null) {
    const cwd = folder();
    if (!cwd) return;
    // Transparent, so that it is one surface with its card.
    const term = new Terminal({ allowTransparency: true, allowProposedApi: true, fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace', fontSize: 14, scrollback: 5000, cursorBlink: true, theme: theme(), windowsPty: { backend: 'conpty' } });
    const fit = new FitAddon(), node = el('div', { className: 'screen' });
    const t = { id: null, key: cwd.toLowerCase(), number: ++count, term, fit, node, ended: false, typed: command ? `${command}\r` : '', sending: false, commands: [], running: null, prompt: null };
    term.loadAddon(fit);
    body.append(node);
    if (beside) pairs.push([beside, t]);
    all.push(t);
    active.set(t.key, t);
    draw();
    term.open(node);
    // The one the user is in is the one that search and “Add to chat” mean.
    node.addEventListener('focusin', () => { if (active.get(t.key) !== t && all.includes(t)) { active.set(t.key, t); draw(); } });
    follow(t);
    fit.fit();
    term.attachCustomKeyEventHandler((e) => {
      const letter = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey) return true;
      if (e.key === '`') return false;
      if (letter === 'f') { if (e.type === 'keydown') { e.preventDefault(); e.stopPropagation(); finder(true); } return false; }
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
      t.id = await invoke('open_terminal', { cwd, cols: term.cols, rows: term.rows, shellKind: localStorage.getItem('shell'), output });
    } catch (error) { close(t); throw error; }
    if (!all.includes(t)) return invoke('close_terminal', { id: t.id });
    fit.fit();
    send(t);
    if (now() === t) term.focus();
  }

  /** Follows the marks of the shell, and makes web addresses clickable. */
  function follow(t) {
    const { term } = t;
    term.parser.registerOscHandler(133, (data) => {
      const [kind, ...rest] = data.split(';'), value = rest.join(';');
      if (kind === 'A') t.prompt = term.registerMarker(0);
      if (kind === 'C') { const text = decode(value); if (text) { t.running = { text, at: Date.now(), prompt: t.prompt, from: term.registerMarker(0) }; draw(); } }
      if (kind === 'D' && t.running) {
        const c = Object.assign(t.running, { code: value === '' ? null : Number(value), to: term.registerMarker(0), took: Date.now() - t.running.at });
        t.running = null;
        t.commands = [...t.commands, c].slice(-200);
        if (c.code !== null) mark(t, c);
        draw();
      }
      return true;
    });
    term.registerLinkProvider({ provideLinks(y, give) {
      const line = term.buffer.active.getLine(y - 1);
      give(line ? links(line.translateToString(true)).map(({ url, from, to }) => ({ text: url, range: { start: { x: from + 1, y }, end: { x: to, y } }, activate: () => openUrl(url) })) : undefined);
    } });
  }
  /** What a command printed. */
  function printed(t, c) {
    const buffer = t.term.buffer.normal, lines = [];
    if (c.from.line < 0 || !c.to || c.to.line < 0) return '';
    for (let i = c.from.line; i < c.to.line; i++) { const line = buffer.getLine(i), part = line?.translateToString(true) ?? ''; if (line?.isWrapped && lines.length) lines.push(lines.pop() + part); else lines.push(part); }
    return lines.join('\n').trimEnd();
  }
  /** A dot beside the prompt: green when it went well, red when it failed. */
  function mark(t, c) {
    if (!c.prompt || c.prompt.line < 0) return;
    const dot = t.term.registerDecoration({ marker: c.prompt, x: 0, width: 1 });
    dot?.onRender((node) => {
      if (node.dataset.ready) return;
      node.dataset.ready = '1';
      node.classList.add('command-mark', ...(c.code ? ['bad'] : []));
      node.title = `${c.code ? `Failed with exit code ${c.code}` : 'Went well'} · ${elapsed(c.took)}`;
      node.onclick = () => menu(node, [
        { label: 'Run again', run: () => { t.typed += direct(`${c.text}\r`); send(t); t.term.focus(); } },
        { label: 'Copy the command', run: () => clipboard().writeText(c.text) }, { label: 'Copy what it printed', run: () => clipboard().writeText(printed(t, c)) }, '-',
        { label: 'Add to chat', run: () => addToChat(`\`\`\`\n> ${c.text}\n${printed(t, c).split('\n').slice(-80).join('\n')}\n[exit code ${c.code}]\n\`\`\`\n`) }]);
    });
  }

  // ---- Find ----

  const words = el('input', { type: 'text', placeholder: 'Find', ariaLabel: 'Find in the terminal', spellcheck: false }), found = el('small'), bar = el('div', { className: 'find-bar', hidden: true }, words, found, button('up', 'Previous (Shift+Enter)', () => seek(-1)), button('down', 'Next (Enter)', () => seek(1)), button('close', 'Close (Esc)', () => finder(false)));
  panel.append(bar);
  let hit = -1;
  function finder(on) {
    if (on && !now()) return;
    bar.hidden = !on;
    if (on) { bar.style.top = `${panel.querySelector('.terminal-bar').offsetHeight + 6}px`; words.value ||= now().term.getSelection().split('\n')[0].trim(); words.select(); words.focus(); hit = -1; if (words.value) seek(-1); } else { now()?.term.clearSelection(); now()?.term.focus(); }
  }
  /** From the end upwards at first, because the latest output matters most. */
  function seek(step) {
    const t = now();
    if (!t) return;
    const buffer = t.term.buffer.active, lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)), all = matches(lines, words.value);
    if (!all.length) { hit = -1; found.textContent = words.value ? 'None' : ''; return t.term.clearSelection(); }
    hit = hit < 0 ? all.length - 1 : (hit + step + all.length) % all.length;
    const [line, column] = all[hit];
    t.term.select(column, line, words.value.length);
    t.term.scrollToLine(Math.max(0, line - Math.floor(t.term.rows / 2)));
    found.textContent = `${hit + 1} of ${all.length}`;
  }
  words.oninput = () => { hit = -1; seek(-1); };
  words.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); seek(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') { e.preventDefault(); finder(false); }
  };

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
    const other = pairs.find((p) => p.includes(t))?.find((x) => x !== t);
    pairs = pairs.filter((p) => !p.includes(t));
    all = all.filter((x) => x !== t);
    t.term.dispose();
    t.node.remove();
    if (active.get(t.key) === t) active.set(t.key, other ?? all.findLast((x) => x.key === t.key));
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
    if (!shown) bar.hidden = true;
    const last = (t) => t.running ?? t.commands.at(-1);
    tabs.replaceChildren(...mine.map((t, i) => el('div', { className: `tab ${t === shown ? 'on' : ''}` }, ...(last(t) ? [el('i', { className: `mark ${t.running ? 'busy' : last(t).code ? 'bad' : ''}` })] : []),
      el('button', { role: 'tab', ariaSelected: String(t === shown), title: last(t)?.text ?? '', textContent: last(t)?.text.split('\n')[0].slice(0, 60) ?? (mine.length > 1 ? `Terminal ${i + 1}` : 'Terminal'), onclick: () => { active.set(t.key, t); draw(); t.term.focus(); } }),
      el('button', { className: 'x', title: 'Close terminal', ariaLabel: 'Close terminal', onclick: () => close(t) }, icon('close')))));
    const pair = seen();
    for (const t of all) { t.node.hidden = !pair.includes(t); t.node.classList.toggle('left', pair.length > 1 && t === pair[0]); t.node.classList.toggle('right', pair.length > 1 && t === pair[1]); t.node.classList.toggle('in-use', pair.length > 1 && t === shown); }
    resize();
  }

  let planned = false;
  function resize() {
    if (planned) return;
    planned = true;
    requestAnimationFrame(() => { planned = false; if (!panel.hidden) for (const t of seen()) if (t.node.clientHeight > 20) t.fit.fit(); });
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
    const past = t.commands.slice(-8).map((c) => `- ${c.text.split('\n')[0].slice(0, 200)}: ${c.code === null ? 'ended' : `exit code ${c.code}`}`);
    return `${past.length ? `Latest commands:\n${past.join('\n')}\n${t.running ? `- ${t.running.text.split('\n')[0].slice(0, 200)}: still running\n` : ''}\nScreen:\n` : ''}${lines.join('\n').trimEnd().split('\n').slice(-count).join('\n')}`;
  }

  return { toggle, sync, ended, run, read, recolor };
}
