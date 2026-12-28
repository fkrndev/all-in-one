// The side panel with tabs: git changes, background tasks and files. Every project folder has its own tabs.
import { el, markdown, parse } from './render.js';
import { icon } from './icons.js';
import { menu, confirmAction, clipboard } from './ui.js';
import { editor, unsafe } from './editor.js';
import { MAX, langOf, lines, paint as colored } from './highlight.js';
import { folderName } from './sidebar.js';
import { floating } from './windows.js';
import { outward } from './place.js';
import { docking } from './docking.js';
import { tree } from './tree.js';

const { invoke } = window.__TAURI__.core;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i, MARKDOWN = /\.(md|mdx|markdown)$/i;
const FIXED = { changes: { title: 'Changes', icon: 'branch' }, tasks: { title: 'Background tasks', icon: 'stack' }, side: { title: 'Side chat', icon: 'chat' }, usage: { title: 'Usage', icon: 'chart' }, preview: { title: 'Preview', icon: 'globe' }, call: { title: 'Call transcript', icon: 'mic' } };

export function sidePanel({ node, views, folder, guard, mention, openTerminal, preview, shown, hide, emptied, saved, unsaved, attach, zoom }) {
  const tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { className: 'side-body' });
  const plus = el('button', { className: 'tool-button', title: 'Open…', ariaLabel: 'Open' }, icon('plus'));
  const wide = el('button', { className: 'tool-button', title: 'Expand', ariaLabel: 'Expand' }, icon('expand'));
  const away = el('button', { className: 'tool-button', title: 'Move', ariaLabel: 'Move' }, icon('outward')), bar = el('div', { className: 'side-bar' }, tabs, plus, el('span', { className: 'space' }), away, wide, el('button', { className: 'tool-button', title: 'Close panel (Ctrl+D)', ariaLabel: 'Close panel', onclick: hide }, icon('close')));
  const files = tree({ folder, guard, current: () => now()?.path, open: (path, stay) => fromTree(path, stay), busy: (path) => here().some((t) => t.path?.toLowerCase() === path.toLowerCase() && t.dirty?.()),
    renamed(from, to) { const under = `${from.toLowerCase()}\\`; for (const t of here()) if (t.path && (t.path.toLowerCase() === from.toLowerCase() || t.path.toLowerCase().startsWith(under)) && !t.dirty?.()) { const next = to + t.path.slice(from.length), was = now() === t; all = all.filter((x) => x !== t); if (was) { active.delete(t.key); openFile(next); } } draw(); } });
  const sideMain = el('div', { className: 'side-main' }, files.node, body);
  const branch = el('button', { className: 'tool-button', title: 'Files', ariaLabel: 'Files', onclick: () => showTree(!treeOn) }, icon('tree'));
  bar.prepend(branch);
  let treeOn = false;
  function showTree(on) { treeOn = on; node.classList.toggle('with-tree', on); branch.ariaPressed = String(on); if (on) { files.refresh().then(() => files.reveal(now()?.path)); } draw(); }
  node.append(bar, sideMain);

  let all = [];
  const active = new Map(), key = () => folder()?.toLowerCase();
  const here = () => all.filter((t) => t.key === key()), now = () => active.get(key());

  // ---- A window of its own ----

  /** Detached tabs. Changes and the like follow the open session; files and Preview belong to one folder. */
  const out = [], loose = (id) => out.find((x) => x.tab.id === id && (FIXED[id] && id !== 'preview' ? true : x.tab.key === key()));
  function detach(t) {
    if (!t || !all.includes(t)) return;
    guard(() => {
      const mine = here(), at = mine.indexOf(t), one = FIXED[t.id] && t.id !== 'preview';
      const entry = { tab: t, win: null };
      entry.win = floating({ title: one ? t.title : `${t.title} · ${folderName(folder())}`, node: t.node, ready: attach, zoom, resized: t.resized, closed() {
        out.splice(out.indexOf(entry), 1);
        // Back into the panel, so that unsaved edits are not lost.
        if (!one || key()) { if (one) t.key = key(); if (!all.some((x) => x.id === t.id && x.key === t.key)) all.push(t); active.set(t.key, t); }
        if (!node.hidden || t.dirty?.()) { shown(); draw(); t.refresh?.(); }
      } });
      // Single pages such as Changes have only one content for all folders.
      all = all.filter((x) => (one ? x.id !== t.id : x !== t));
      out.push(entry);
      if (now() === t) active.set(t.key, mine[at + 1] ?? mine[at - 1]);
      for (const [k, x] of active) if (x && !all.includes(x)) active.set(k, all.find((y) => y.key === k));
      if (!here().length) hide(); else { draw(); now().refresh?.(); }
      setTimeout(() => { t.resized?.(); t.refresh?.(); }, 300);
    });
  }

  function open(id, make) {
    if (!key()) return;
    const gone = loose(id);
    if (gone) { gone.win.focus(); return gone.tab.refresh?.(); }
    let t = here().find((x) => x.id === id);
    if (id === 'preview') make = () => preview(folder());
    // The page itself stays the same object, because it marks its own tab.
    if (!t) { t = Object.assign(make?.() ?? {}, { id, key: key() }); t = Object.assign(t, { ...FIXED[id], ...views[id], ...t }); all.push(t); }
    active.set(t.key, t);
    shown();
    draw();
    t.refresh?.();
  }

  const discard = (name) => confirmAction('Discard your edits?', `“${name}” has changes that are not saved.`, 'Discard');
  async function close(t) {
    if (t.dirty?.() && !await discard(t.title)) return;
    if (!all.includes(t)) return;
    const mine = here(), at = mine.indexOf(t);
    all = all.filter((x) => x !== t);
    if (now() === t) active.set(t.key, mine[at + 1] ?? mine[at - 1]);
    unsaved(pending());
    if (!here().length && !treeOn) emptied(); else draw();
  }
  /** Names of files with unsaved edits, in all folders. */
  const pending = () => [...all, ...out.map((x) => x.tab)].filter((t) => t.dirty?.()).map((t) => t.title);

  function draw() {
    const mine = here(), current = now();
    for (const { tab, win } of out) win.rename(`${tab.dirty?.() ? '● ' : ''}${tab.title}`);
    tabs.replaceChildren(...mine.map((t) => { const tab = el('div', { className: `tab ${t === current ? 'on' : ''} ${t.passing ? 'passing' : ''}` },
      el('button', { role: 'tab', ariaSelected: String(t === current), title: t.path ?? t.title, onclick: () => { active.set(t.key, t); draw(); t.refresh?.(); } }, icon(t.icon), t.title, ...(t.dirty?.() ? [el('span', { className: 'unsaved', title: 'Not saved', ariaLabel: 'Not saved' })] : [])),
      el('button', { className: 'x', title: 'Close tab', ariaLabel: `Close ${t.title}`, onclick: () => close(t) }, icon('close'))); if (t.path) tab.dataset.file = t.path; tab.tab = t; return tab; }));
    if (current && body.firstChild !== current.node) body.replaceChildren(current.node);
    if (!current) body.replaceChildren(...(treeOn ? [el('p', { className: 'choose', textContent: 'Choose a file on the left to see or change it.' })] : []));
    if (treeOn) files.draw();
  }

  /** A click in the tree shows a file in a tab that the next click uses again, unless it was changed or opened with a double click. */
  function fromTree(path, stay) {
    const known = here().find((t) => t.path?.toLowerCase() === path.toLowerCase());
    if (!known) { const old = here().find((t) => t.passing && !t.dirty?.()); if (old) { all = all.filter((x) => x !== old); if (now() === old) active.delete(old.key); } }
    openFile(path);
    const t = now();
    if (t?.path?.toLowerCase() !== path.toLowerCase()) return;
    if (!known) { t.passing = !stay; t.write?.(); } else if (stay) t.passing = false;
    draw();
  }

  // ---- Files ----

  /** `line` scrolls to that line of the file. */
  function openFile(path, line = null, edit = false) {
    path = outward(folder(), path);
    const full = /^([a-z]:|[\\/])/i.test(path) ? path : `${folder()}\\${path.replaceAll('/', '\\')}`;
    const id = `file:${full.toLowerCase()}`;
    open(id, () => fileTab(full));
    const tab = now()?.id === id ? now() : loose(id)?.tab;
    if (edit && tab) { tab.passing = false; tab.write(); }
    if (line) tab?.go?.(line);
  }

  function fileTab(path) {
    const home = folder(), inside = path.toLowerCase().startsWith(home.toLowerCase() + '\\'), short = inside ? path.slice(home.length + 1) : path;
    const content = el('div', { className: 'file-content' }), rich = MARKDOWN.test(path), lang = langOf(path);
    let source = rich ? store.source : true, text = null, last = null, edit = null, wasDirty = false, goal = null;
    const press = (name, title, onclick, on) => el('button', { className: 'tool-button', title, ariaLabel: title, ...(on === undefined ? {} : { ariaPressed: String(on) }), onclick }, icon(name));
    const bar = el('div', { className: 'file-bar' }), parts = short.split('\\');
    const headings = () => [...content.querySelectorAll('h3')];

    function start() {
      guard(() => {
        const why = unsafe(text);
        if (why) throw why;
        const top = content.getBoundingClientRect().top, line = source ? [...content.querySelectorAll('.source > div')].findIndex((d) => d.getBoundingClientRect().bottom > top + 8) : 0;
        edit = editor({ text, line: Math.max(line, 0), name: short, lang, guard, save: (next, before) => invoke('save_text', { path, text: next, before }), read: () => invoke('read_text', { path }).catch(() => null),
          changed(done) { if (done) { text = edit.value(); saved(); } if (done || edit.dirty() !== wasDirty || edit.blocked()) { wasDirty = edit.dirty(); if (wasDirty) tab.passing = false; draw(); unsaved(pending()); } drawBar(); } });
        content.replaceChildren(edit.node);
        content.classList.add('editing');
        edit.focus();
        drawBar();
      });
    }
    async function stop() {
      if (edit.dirty() && !await discard(parts.at(-1))) return;
      const line = edit.line();
      edit = null; last = null; wasDirty = false;
      content.classList.remove('editing');
      draw();
      unsaved(pending());
      await refresh();
      if (source) content.querySelectorAll('.source > div')[line]?.scrollIntoView({ block: 'start' });
    }

    function drawBar() {
      if (edit) {
        const dirty = edit.dirty(), save = el('button', { className: 'primary small', textContent: 'Save', title: 'Save (Ctrl+S)', disabled: !dirty || edit.blocked(), onclick: () => edit.save() });
        return bar.replaceChildren(el('span', { className: 'path', title: path }, ...(parts.length > 1 ? [el('small', { textContent: `${parts.slice(0, -1).join(' \\ ')} \\ ` })] : []), parts.at(-1)), el('span', { className: 'space' }), el('button', { className: 'small', textContent: dirty ? 'Discard' : 'Done', onclick: stop }), save);
      }
      const outline = press('list', 'Outline', () => { const list = headings(); if (list.length) menu(outline, list.map((x) => ({ label: x.textContent, run: () => x.scrollIntoView({ block: 'start' }) }))); });
      outline.disabled = source || !parse(text ?? '').some((b) => b.type === 'heading');
      const more = press('more', 'More', () => menu(more, [
        { label: 'Mention in chat', run: () => mention(short.replaceAll('\\', '/')) },
        { label: 'Show in Explorer', run: () => guard(() => invoke('reveal', { path })) }]));
      const copy = press('copy', 'Copy contents', () => clipboard().writeText(text).then(() => { copy.replaceChildren(icon('check')); setTimeout(() => copy.replaceChildren(icon('copy')), 1200); }));
      copy.disabled = text === null;
      const change = press('edit', 'Edit', start);
      change.disabled = text === null;
      bar.replaceChildren(el('span', { className: 'path', title: path }, ...(parts.length > 1 ? [el('small', { textContent: `${parts.slice(0, -1).join(' \\ ')} \\ ` })] : []), parts.at(-1)), el('span', { className: 'space' }),
        ...(rich ? [el('span', { className: 'pair' }, press('eye', 'Preview', () => mode(false), !source), press('code', 'Source', () => mode(true), source))] : []), change, copy, ...(rich ? [outline] : []), more);
    }
    function mode(value) { source = store.source = value; last = null; paint(); }

    function paint() {
      drawBar();
      if (text === last) return;
      last = text;
      const top = content.scrollTop;
      if (rich && !source) content.replaceChildren(el('div', { className: 'document agent' }, ...markdown(text)));
      else content.replaceChildren(el('pre', { className: 'source' }, ...(lang && text.length < MAX ? lines(text.replace(/\n$/, ''), lang).map((line) => el('div', {}, ...colored(line))) : text.replace(/\n$/, '').split('\n').map((line) => el('div', { textContent: line })))));
      content.scrollTop = top;
      reach();
    }
    function reach() {
      const row = goal && content.querySelectorAll('.source > div')[goal - 1];
      if (!row) return;
      goal = null;
      row.scrollIntoView({ block: 'center' });
      row.classList.add('spotted');
      setTimeout(() => row.classList.remove('spotted'), 1800);
    }
    /** Lines only exist in the source, so a Markdown file leaves its preview for this. */
    function go(line) {
      if (edit) return;
      goal = line;
      if (!source) { source = true; last = null; if (text !== null) return paint(); }
      reach();
    }

    /** Opened to be changed: as soon as the text is there, unless editing could damage the file. */
    let wants = false;
    function write() { if (edit) return edit.focus(); wants = true; if (text !== null) begin(); }
    function begin() { wants = false; if (text.length < 1_000_000 && !unsafe(text)) start(); }

    async function refresh() {
      if (edit) return edit.refresh();
      if (IMAGE.test(path)) {
        const image = await invoke('read_image', { path }).catch((e) => String(e));
        content.replaceChildren(typeof image === 'string' ? el('p', { className: 'note', textContent: image }) : el('img', { src: `data:${image.mimeType};base64,${image.data}`, alt: parts.at(-1) }));
        return drawBar();
      }
      try {
        const next = await invoke('read_text', { path });
        // Editing may have started while the file was being read.
        if (edit) return;
        text = next;
        if (text !== null) { paint(); if (wants) begin(); return; }
        content.replaceChildren(el('p', { className: 'note', textContent: 'Binary file, or too large to show.' }));
      } catch (error) { text = null; content.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
      last = null;
      drawBar();
    }
    const tab = { title: parts.at(-1), icon: IMAGE.test(path) ? 'file' : rich ? 'file' : 'code', path, node: el('div', { className: 'file' }, bar, content), refresh, go, write, dirty: () => Boolean(edit?.dirty()) };
    return tab;
  }
  const store = { get source() { return localStorage.getItem('markdown-source') === 'true'; }, set source(v) { localStorage.setItem('markdown-source', v); } };

  plus.onclick = async () => {
    const files = await invoke('list_files', { cwd: folder() }).catch(() => []);
    menu(plus, [
      { label: 'Changes', icon: 'branch', run: () => open('changes') }, { label: 'Preview', icon: 'globe', run: () => open('preview') }, { label: 'Background tasks', icon: 'stack', run: () => open('tasks') }, { label: 'Side chat', icon: 'chat', run: () => open('side') }, { label: 'Usage', icon: 'chart', run: () => open('usage') }, { label: 'Call transcript', icon: 'mic', run: () => open('call') }, { label: 'Terminal', icon: 'terminal', run: openTerminal },
      { label: 'File', icon: 'file', sub: () => files.slice(0, 3000).map((path) => ({ label: folderName(path), hint: path, note: path.split('/').slice(0, -1).join('/'), run: () => openFile(path) })) }]);
  };
  const dock = docking({ node, middle: document.getElementById('middle'), terminal: document.getElementById('terminal'), bar, tabAt: (n) => n.closest?.('.tab')?.tab ?? null, detach,
    reorder(t, before) { all = all.filter((x) => x !== t); if (before) all.splice(all.indexOf(before), 0, t); else all.push(t); active.set(t.key, t); draw(); t.refresh?.(); } });
  away.onclick = () => menu(away, [
    { label: 'Open this tab in its own window', icon: 'external', hint: 'You can also drag the tab out of the window', run: () => detach(now()) }, '-',
    ...dock.spots.map(([id, name]) => ({ label: `Panel ${id === 'bottom' ? 'at the bottom' : `on the ${id}`}`, checked: dock.spot === id, run: () => dock.place(id) }))]);
  function widen(on) {
    document.body.classList.toggle('side-full', on);
    wide.replaceChildren(icon(on ? 'shrink' : 'expand'));
    wide.title = wide.ariaLabel = on ? 'Shrink' : 'Expand';
  }
  wide.onclick = () => widen(!document.body.classList.contains('side-full'));

  let last = null, followed = null;
  return {
    open, openFile,
    /** The code view: the tree and one file fill the window, for changes made by hand. */
    code(on) { widen(on); showTree(on); },
    coding: () => treeOn && document.body.classList.contains('side-full'), treeItems: files.items,
    /** Closes the tab in view. */
    closeTab() { if (now()) close(now()); },
    /** The panel was opened with its button: use the last tab, or the git changes. */
    start: () => (now() || treeOn ? draw() : open('changes')),
    /** The folder may have changed. */
    sync() { if (key() && key() !== followed) { followed = key(); for (const { tab } of out) if (FIXED[tab.id] && tab.id !== 'preview') tab.refresh?.(); } if (node.hidden || !key() || key() === last) return; last = key(); if (treeOn) files.refresh(); if (now()) { draw(); now().refresh?.(); } else if (treeOn) draw(); else open('changes'); },
    /** The agent may just have changed the file. */
    reload() { for (const { tab } of out) tab.refresh?.(); if (!node.hidden) { now()?.refresh?.(); if (treeOn) files.refresh(); } },
    /** `floating: false` only asks about the panel itself. */
    showing: (id, floating = true) => (!node.hidden && now()?.id === id) || (floating && out.some((x) => x.tab.id === id)),
    /** Theme, size and view of the detached windows follow. */
    follow() { for (const { win } of out) win.follow(); },
    collapse() { widen(false); },
  };
}
