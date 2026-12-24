// Panel kanan bertab: perubahan git, tugas latar, dan isi file. Setiap folder proyek punya tabnya sendiri.
import { el, markdown, parse } from './render.js';
import { icon } from './icons.js';
import { menu, confirmAction } from './ui.js';
import { editor, unsafe } from './editor.js';
import { MAX, langOf, lines, paint as colored } from './highlight.js';
import { folderName } from './sidebar.js';

const { invoke } = window.__TAURI__.core;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i, MARKDOWN = /\.(md|mdx|markdown)$/i;
const FIXED = { changes: { title: 'Changes', icon: 'branch' }, tasks: { title: 'Background tasks', icon: 'stack' }, side: { title: 'Side chat', icon: 'chat' }, usage: { title: 'Usage', icon: 'chart' }, preview: { title: 'Preview', icon: 'globe' } };

export function sidePanel({ node, views, folder, guard, mention, openTerminal, preview, shown, hide, saved, unsaved }) {
  const tabs = el('div', { className: 'tabs', role: 'tablist' }), body = el('div', { className: 'side-body' });
  const plus = el('button', { className: 'tool-button', title: 'Open…', ariaLabel: 'Open' }, icon('plus'));
  const wide = el('button', { className: 'tool-button', title: 'Expand', ariaLabel: 'Expand' }, icon('expand'));
  node.append(el('div', { className: 'side-bar' }, tabs, plus, el('span', { className: 'space' }), wide, el('button', { className: 'tool-button', title: 'Close panel (Ctrl+D)', ariaLabel: 'Close panel', onclick: hide }, icon('close'))), body);

  let all = [];
  const active = new Map(), key = () => folder()?.toLowerCase();
  const here = () => all.filter((t) => t.key === key()), now = () => active.get(key());

  function open(id, make) {
    if (!key()) return;
    let t = here().find((x) => x.id === id);
    if (id === 'preview') make = () => preview(folder());
    if (!t) { t = { id, key: key(), ...FIXED[id], ...views[id], ...make?.() }; all.push(t); }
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
    if (!here().length) hide(); else draw();
  }
  /** Nama file yang suntingannya belum disimpan, di semua folder. */
  const pending = () => all.filter((t) => t.dirty?.()).map((t) => t.title);

  function draw() {
    const mine = here(), current = now();
    tabs.replaceChildren(...mine.map((t) => { const tab = el('div', { className: `tab ${t === current ? 'on' : ''}` },
      el('button', { role: 'tab', ariaSelected: String(t === current), title: t.path ?? t.title, onclick: () => { active.set(t.key, t); draw(); t.refresh?.(); } }, icon(t.icon), t.title, ...(t.dirty?.() ? [el('span', { className: 'unsaved', title: 'Not saved', ariaLabel: 'Not saved' })] : [])),
      el('button', { className: 'x', title: 'Close tab', ariaLabel: `Close ${t.title}`, onclick: () => close(t) }, icon('close'))); if (t.path) tab.dataset.file = t.path; return tab; }));
    if (current && body.firstChild !== current.node) body.replaceChildren(current.node);
    if (!current) body.replaceChildren();
  }

  // ---- File ----

  function openFile(path) {
    const full = /^([a-z]:|[\\/])/i.test(path) ? path : `${folder()}\\${path.replaceAll('/', '\\')}`;
    open(`file:${full.toLowerCase()}`, () => fileTab(full));
  }

  function fileTab(path) {
    const home = folder(), inside = path.toLowerCase().startsWith(home.toLowerCase() + '\\'), short = inside ? path.slice(home.length + 1) : path;
    const content = el('div', { className: 'file-content' }), rich = MARKDOWN.test(path), lang = langOf(path);
    let source = rich ? store.source : true, text = null, last = null, edit = null, wasDirty = false;
    const press = (name, title, onclick, on) => el('button', { className: 'tool-button', title, ariaLabel: title, ...(on === undefined ? {} : { ariaPressed: String(on) }), onclick }, icon(name));
    const bar = el('div', { className: 'file-bar' }), parts = short.split('\\');
    const headings = () => [...content.querySelectorAll('h3')];

    function start() {
      guard(() => {
        const why = unsafe(text);
        if (why) throw why;
        const top = content.getBoundingClientRect().top, line = source ? [...content.querySelectorAll('.source > div')].findIndex((d) => d.getBoundingClientRect().bottom > top + 8) : 0;
        edit = editor({ text, line: Math.max(line, 0), name: short, lang, guard, save: (next, before) => invoke('save_text', { path, text: next, before }), read: () => invoke('read_text', { path }).catch(() => null),
          changed(done) { if (done) { text = edit.value(); saved(); } if (done || edit.dirty() !== wasDirty || edit.blocked()) { wasDirty = edit.dirty(); draw(); unsaved(pending()); } drawBar(); } });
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
      const copy = press('copy', 'Copy contents', () => navigator.clipboard.writeText(text).then(() => { copy.replaceChildren(icon('check')); setTimeout(() => copy.replaceChildren(icon('copy')), 1200); }));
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
    }

    async function refresh() {
      if (edit) return edit.refresh();
      if (IMAGE.test(path)) {
        const image = await invoke('read_image', { path }).catch((e) => String(e));
        content.replaceChildren(typeof image === 'string' ? el('p', { className: 'note', textContent: image }) : el('img', { src: `data:${image.mimeType};base64,${image.data}`, alt: parts.at(-1) }));
        return drawBar();
      }
      try {
        const next = await invoke('read_text', { path });
        // Penyuntingan bisa saja dimulai selama filenya dibaca.
        if (edit) return;
        text = next;
        if (text !== null) return paint();
        content.replaceChildren(el('p', { className: 'note', textContent: 'Binary file, or too large to show.' }));
      } catch (error) { text = null; content.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
      last = null;
      drawBar();
    }
    return { title: parts.at(-1), icon: IMAGE.test(path) ? 'file' : rich ? 'file' : 'code', path, node: el('div', { className: 'file' }, bar, content), refresh, dirty: () => Boolean(edit?.dirty()) };
  }
  const store = { get source() { return localStorage.getItem('markdown-source') === 'true'; }, set source(v) { localStorage.setItem('markdown-source', v); } };

  plus.onclick = async () => {
    const files = await invoke('list_files', { cwd: folder() }).catch(() => []);
    menu(plus, [
      { label: 'Changes', icon: 'branch', run: () => open('changes') }, { label: 'Preview', icon: 'globe', run: () => open('preview') }, { label: 'Background tasks', icon: 'stack', run: () => open('tasks') }, { label: 'Side chat', icon: 'chat', run: () => open('side') }, { label: 'Usage', icon: 'chart', run: () => open('usage') }, { label: 'Terminal', icon: 'terminal', run: openTerminal },
      { label: 'File', icon: 'file', sub: () => files.slice(0, 3000).map((path) => ({ label: folderName(path), hint: path, note: path.split('/').slice(0, -1).join('/'), run: () => openFile(path) })) }]);
  };
  wide.onclick = () => {
    const on = document.body.classList.toggle('side-full');
    wide.replaceChildren(icon(on ? 'shrink' : 'expand'));
    wide.title = wide.ariaLabel = on ? 'Shrink' : 'Expand';
  };

  let last = null;
  return {
    open, openFile,
    /** Menutup tab yang sedang terlihat. */
    closeTab() { if (now()) close(now()); },
    /** Panel dibuka lewat tombolnya: pakai tab terakhir, atau perubahan git. */
    start: () => (now() ? draw() : open('changes')),
    /** Folder bisa saja berganti. */
    sync() { if (node.hidden || !key() || key() === last) return; last = key(); if (now()) { draw(); now().refresh?.(); } else open('changes'); },
    /** Isi file mungkin baru diubah agent. */
    reload() { if (!node.hidden) now()?.refresh?.(); },
    showing: (id) => !node.hidden && now()?.id === id,
    collapse() { document.body.classList.remove('side-full'); wide.replaceChildren(icon('expand')); },
  };
}
