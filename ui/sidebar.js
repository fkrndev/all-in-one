// Daftar sesi per folder.
import { el } from './render.js';
import { icon } from './icons.js';
import { menu } from './ui.js';
import { agents, agentOf, agentsOf } from './agents.js';

const LIMIT = 10;
export const folderName = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export function sidebar({ node, filter, select, create, rename, remove }) {
  const opened = new Set(JSON.parse(localStorage.getItem('opened') ?? '[]')), full = new Set();
  let shown = '', only = localStorage.getItem('only') ?? 'all', last = '';

  /** Tombol All / Devin / Claude di atas daftar. */
  function choose(id, redraw) {
    only = id;
    localStorage.setItem('only', id);
    redraw();
  }
  function drawFilter(redraw) {
    filter.replaceChildren(...[{ id: 'all', name: 'All' }, ...Object.values(agents)].map((a) => el('button', { type: 'button', textContent: a.name, ariaPressed: String(a.id === only), onclick: () => choose(a.id, redraw) })));
  }

  const state = (s) => (s.asks.size ? 'asks' : s.busy ? 'busy' : s.unread ? 'unread' : '');
  const TITLE = { asks: 'Waiting for your permission', busy: 'Working', unread: 'Finished' };
  const dot = (kind) => (kind ? [el('span', { className: `dot ${kind}`, title: TITLE[kind] })] : []);

  function toggle(key) {
    if (!opened.delete(key)) opened.add(key);
    localStorage.setItem('opened', JSON.stringify([...opened]));
  }

  function draw(sessions, current) {
    // Sesi yang baru dibuka tidak boleh tersembunyi oleh filter yang masih menyala.
    const now = current && !current.empty ? current.id : '';
    if (now && now !== last && only !== 'all' && !agentsOf(current).some((a) => a.id === only)) { only = 'all'; localStorage.setItem('only', only); }
    last = now;
    const groups = new Map();
    for (const s of sessions) {
      if (s.empty || (only !== 'all' && !agentsOf(s).some((a) => a.id === only))) continue;
      // Sesi di worktree tetap berkumpul dengan proyek asalnya.
      const key = s.home.toLowerCase();
      if (!groups.has(key)) groups.set(key, { key, cwd: s.home, list: [] });
      groups.get(key).list.push(s);
    }
    const sorted = [...groups.values()].sort((a, b) => folderName(a.cwd).localeCompare(folderName(b.cwd), undefined, { sensitivity: 'base' }));
    for (const g of sorted) g.list.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    // Digambar ulang hanya saat isinya berubah, supaya menu yang terbuka tidak kehilangan jangkarnya.
    const key = JSON.stringify([sorted.map((g) => [g.key, opened.has(g.key), full.has(g.key), g.list.map((s) => [s.id, s.title, state(s), agentsOf(s).length, s.branch])]), current?.id, only]);
    if (key === shown) return;
    shown = key;
    const redraw = () => draw(sessions, current);
    drawFilter(redraw);
    if (!sorted.length && only !== 'all') return node.replaceChildren(el('p', { className: 'none', textContent: `No ${agents[only].name} sessions yet.` }));
    node.replaceChildren(...sorted.map((g) => {
      const open = opened.has(g.key), rows = open ? (full.has(g.key) ? g.list : g.list.slice(0, LIMIT)) : [];
      const worst = ['asks', 'busy', 'unread'].find((k) => g.list.some((s) => state(s) === k));
      const head = el('div', { className: 'group' },
        el('button', { className: 'name', title: g.cwd, ariaExpanded: String(open), onclick: () => { toggle(g.key); redraw(); } }, el('span', { textContent: folderName(g.cwd) }), icon(open ? 'down' : 'right')),
        ...(open ? [] : dot(worst)),
        el('button', { className: 'act', title: `New session in ${folderName(g.cwd)}`, ariaLabel: 'New session here', onclick: () => create(g.cwd) }, icon('plus')));
      const list = el('ul', {}, ...rows.map((s) => {
        const more = el('button', { className: 'act', title: 'More', ariaLabel: 'More' }, icon('more'));
        more.onclick = () => menu(more, [{ label: 'Rename', run: () => rename(s) }, { label: 'Delete', danger: true, run: () => remove(s) }]);
        return el('li', { className: s === current ? 'current' : '' }, el('button', { className: 'open', textContent: s.title || 'New session', title: s.title, onclick: () => select(s) }), ...(s.branch ? [el('span', { className: 'apart', title: `In its own worktree, on ${s.branch}` }, icon('branch'))] : []), el('small', { className: `who ${agentOf(s).id}`, title: agentsOf(s).length > 1 ? `Shared by ${agentsOf(s).map((a) => a.name).join(' and ')}` : '' }, ...(agentsOf(s).length > 1 ? [icon('swap')] : []), agentOf(s).name), ...dot(state(s)), more);
      }));
      if (rows.length < g.list.length && open) list.append(el('li', {}, el('button', { className: 'open dim', textContent: `Show ${g.list.length - rows.length} more`, onclick: () => { full.add(g.key); redraw(); } })));
      return el('section', {}, head, list);
    }));
  }

  return { draw, reveal(cwd) { if (!opened.has(cwd.toLowerCase())) toggle(cwd.toLowerCase()); } };
}
