// The folders and files of a project, as a tree next to the open file. A folder is only read when it is opened.
import { el } from './render.js';
import { icon } from './icons.js';
import { menuAt, askText, clipboard } from './ui.js';
import { rank } from './match.js';
import { folderName } from './sidebar.js';

const { invoke } = globalThis.window?.__TAURI__?.core ?? {};
const FOUND = 200;

/** The rows to show: `{ path, name, folder, depth }`. `read` holds what is known of each folder, `opened` which ones are open. */
export function rows(home, read, opened, depth = 0) {
  return (read.get(home.toLowerCase()) ?? []).flatMap(({ name, folder }) => {
    const path = `${home}\\${name}`;
    return [{ path, name, folder, depth }, ...(folder && opened.has(path.toLowerCase()) ? rows(path, read, opened, depth + 1) : [])];
  });
}

/** `open(path, keep)` shows a file; `current()` is the path of the file in view; `renamed(from, to)` follows a new name. */
export function tree({ folder, open, current, renamed, busy, guard }) {
  const list = el('div', { className: 'tree-list', role: 'tree', ariaLabel: 'Files', tabIndex: -1 }), field = el('input', { type: 'search', placeholder: 'Find a file', ariaLabel: 'Find a file' }), title = el('span', { className: 'path' });
  const press = (name, label, run) => el('button', { type: 'button', className: 'tool-button', title: label, ariaLabel: label, onclick: run }, icon(name));
  const node = el('div', { className: 'tree' }, el('div', { className: 'tree-bar' }, title, el('span', { className: 'space' }), press('plus', 'New file', () => create(home(), false)), press('folder', 'New folder', () => create(home(), true)), press('collapse', 'Close all folders', () => { opened = new Set(); keep(); draw(); })), el('div', { className: 'tree-find' }, field), list);
  let read = new Map(), opened = new Set(), key = null, marks = new Map(), found = null, turn = 0;
  const home = () => folder()?.replace(/[\\/]+$/, ''), saved = () => JSON.parse(localStorage.getItem('tree') ?? '{}');
  function keep() { const all = saved(); delete all[key]; localStorage.setItem('tree', JSON.stringify(Object.fromEntries([...Object.entries(all).slice(-19), [key, [...opened].slice(0, 200)]]))); }

  async function load(path) { read.set(path.toLowerCase(), await invoke('list_folder', { path })); }

  /** Reads what is open once more, because agents add and remove files. */
  async function refresh() {
    const base = home();
    if (!base) return;
    if (key !== base.toLowerCase()) { key = base.toLowerCase(); read = new Map(); opened = new Set(saved()[key] ?? []); marks = new Map(); found = null; field.value = ''; list.scrollTop = 0; }
    const mine = ++turn, next = new Map(), walk = async (path) => {
      const entries = await invoke('list_folder', { path }).catch((e) => { if (path === base) throw e; return null; });
      if (!entries) { opened.delete(path.toLowerCase()); return; }
      next.set(path.toLowerCase(), entries);
      await Promise.all(entries.filter((x) => x.folder && opened.has(`${path}\\${x.name}`.toLowerCase())).map((x) => walk(`${path}\\${x.name}`)));
    };
    try { await walk(base); } catch (e) { if (mine === turn) list.replaceChildren(el('p', { className: 'note error', textContent: String(e) })); return; }
    if (mine !== turn) return;
    read = next;
    draw();
    const state = await invoke('changes', { cwd: base }).catch(() => null);
    if (mine !== turn || !state?.files) return;
    marks = new Map(state.files.map((f) => [`${(state.root ?? base).replaceAll('/', '\\')}\\${f.path.replaceAll('/', '\\')}`.toLowerCase(), f.kind]));
    draw();
  }

  async function toggle(path) {
    const id = path.toLowerCase();
    if (!opened.delete(id)) { if (!read.has(id)) await load(path); opened.add(id); }
    keep();
    draw();
  }
  /** Opens the folders above a file, so that it can be seen. */
  async function reveal(path) {
    const base = home();
    if (!base || !path?.toLowerCase().startsWith(`${base.toLowerCase()}\\`)) return draw();
    const parts = path.slice(base.length + 1).split('\\').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) { const dir = `${base}\\${parts.slice(0, i).join('\\')}`; if (!opened.has(dir.toLowerCase())) { if (!read.has(dir.toLowerCase())) await load(dir).catch(() => {}); opened.add(dir.toLowerCase()); } }
    draw();
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  function create(where, directory) {
    guard(async () => {
      const name = await askText(directory ? 'Name of the new folder' : 'Name of the new file', '');
      if (!name) return;
      const path = await invoke('make_entry', { folder: where, name, directory });
      if (where !== home()) opened.add(where.toLowerCase());
      await refresh();
      if (!directory) open(path, true);
    });
  }
  function rename(path) {
    guard(async () => {
      if (busy(path)) throw 'Save or discard your edits in this file first.';
      const name = await askText('New name', folderName(path));
      if (!name || name === folderName(path)) return;
      renamed(path, await invoke('rename_entry', { path, name }));
      await refresh();
    });
  }
  /** What can be done with one row, besides what every file offers. */
  const actions = (x) => [
    ...(x.folder ? [{ label: 'New file', icon: 'plus', run: () => create(x.path, false) }, { label: 'New folder', icon: 'folder', run: () => create(x.path, true) }] : []),
    { label: 'Rename', icon: 'edit', run: () => rename(x.path) },
    ...(x.folder ? ['-', { label: 'Show in Explorer', icon: 'folder', run: () => guard(() => invoke('reveal', { path: x.path })) }, { label: 'Copy path', icon: 'copy', run: () => clipboard().writeText(x.path) }] : [])];

  function row(x, chosen) {
    const mark = marks.get(x.path.toLowerCase()), inside = x.folder && [...marks.keys()].some((k) => k.startsWith(`${x.path.toLowerCase()}\\`)), open1 = x.folder && opened.has(x.path.toLowerCase());
    const b = el('button', { type: 'button', role: 'treeitem', className: `${chosen ? 'on' : ''} ${mark ? 'changed' : inside ? 'inside' : ''}`, title: x.where ?? '', ...(x.folder ? { ariaExpanded: String(open1) } : {}) },
      x.folder ? icon(open1 ? 'down' : 'right') : icon('file'), el('span', { textContent: x.name }), ...(x.where ? [el('small', { textContent: x.where })] : []), ...(mark ? [el('small', { className: 'mark', textContent: { new: 'N', deleted: 'D', renamed: 'R' }[mark] ?? 'M', title: `Not committed: ${mark}` })] : []));
    b.style.paddingLeft = `${8 + x.depth * 13}px`;
    b.row = x;
    if (!x.folder) b.dataset.file = x.path;
    b.onclick = () => guard(() => (x.folder ? toggle(x.path) : open(x.path, false)));
    b.ondblclick = () => { if (!x.folder) open(x.path, true); };
    if (x.folder) b.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); menuAt(b.ownerDocument, e.clientX, e.clientY, actions(x)); };
    return b;
  }

  function draw() {
    const base = home();
    if (!base) return;
    title.textContent = folderName(base);
    title.title = base;
    const now = current()?.toLowerCase(), at = list.contains(node.ownerDocument.activeElement) ? node.ownerDocument.activeElement.row?.path : null, top = list.scrollTop;
    const shown = found ? found.map((path) => { const full = `${base}\\${path.replaceAll('/', '\\')}`; return { path: full, name: folderName(path), folder: false, depth: 0, where: path.split('/').slice(0, -1).join('/') }; }) : rows(base, read, opened);
    list.replaceChildren(...shown.map((x) => row(x, x.path.toLowerCase() === now)), ...(shown.length ? [] : [el('p', { className: 'note', textContent: found ? 'No file with that name.' : 'This folder is empty.' })]));
    list.scrollTop = top;
    if (at) [...list.children].find((b) => b.row?.path === at)?.focus({ preventScroll: true });
  }

  let files = null;
  field.onfocus = () => { files = invoke('list_files', { cwd: home() }).catch(() => []); };
  field.oninput = async () => {
    const query = field.value.trim();
    if (!query) { found = null; return draw(); }
    const all = await (files ??= invoke('list_files', { cwd: home() }).catch(() => []));
    if (field.value.trim() !== query) return;
    found = rank(all, query, (x) => x, FOUND);
    draw();
  };
  field.onkeydown = (e) => {
    if (e.key === 'Escape' && field.value) { e.stopPropagation(); field.value = ''; found = null; draw(); }
    if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('button')?.focus(); }
  };
  list.onkeydown = (e) => {
    const b = e.target.closest('button'), all = [...list.querySelectorAll('button')], at = all.indexOf(b), x = b?.row;
    if (!x) return;
    const to = { ArrowDown: all[at + 1], ArrowUp: all[at - 1] ?? field, Home: all[0], End: all.at(-1) }[e.key];
    if (to) { e.preventDefault(); return to.focus(); }
    if (e.key === 'F2') { e.preventDefault(); return rename(x.path); }
    if (e.key === 'ArrowRight' && x.folder) { e.preventDefault(); return opened.has(x.path.toLowerCase()) ? all[at + 1]?.focus() : guard(() => toggle(x.path)); }
    if (e.key !== 'ArrowLeft') return;
    e.preventDefault();
    if (x.folder && opened.has(x.path.toLowerCase())) return guard(() => toggle(x.path));
    all.slice(0, at).findLast((y) => y.row.depth < x.depth)?.focus();
  };
  return { node, refresh, reveal, draw, find: () => { field.focus(); field.select(); }, items: (target) => { const x = target.closest?.('.tree-list button')?.row; return x && !x.folder ? actions(x) : []; } };
}
