// The list of sessions per folder.
import { el } from './render.js';
import { icon } from './icons.js';
import { menu } from './ui.js';
import { agents, agentOf, agentsOf } from './agents.js';
import { placeOf } from './place.js';

const LIMIT = 10;
export const folderName = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const PINNED = '*pinned';
/** Pins and the archive belong to the conversation, even when its agent changes. */
export const markOf = (s) => s.link?.id ?? s.id;

export function sidebar({ node, filter, select, beside, create, actions, marked }) {
  const opened = new Set(JSON.parse(localStorage.getItem('opened') ?? '[]')), full = new Set();
  let shown = '', only = localStorage.getItem('only') ?? 'all', last = '';
  let recent = localStorage.getItem('folders-by') === 'recent', archive = false;

  /** The All / Devin / Claude buttons above the list. */
  function choose(id, redraw) {
    only = id;
    localStorage.setItem('only', id);
    redraw();
  }
  function drawFilter(redraw) {
    filter.replaceChildren(...[{ id: 'all', name: 'All' }, ...Object.values(agents)].map((a) => el('button', { type: 'button', textContent: a.name, ariaPressed: String(a.id === only), onclick: () => choose(a.id, redraw) })));
    const how = el('button', { type: 'button', className: 'how', title: 'Sort and archive', ariaLabel: 'Sort and archive', ariaPressed: String(archive) }, icon('sort'));
    const by = (value) => { recent = value; localStorage.setItem('folders-by', value ? 'recent' : 'name'); redraw(); };
    how.onclick = () => menu(how, [
      { label: 'Folders by name', checked: !recent, run: () => by(false) }, { label: 'Folders by last activity', checked: recent, run: () => by(true) }, '-',
      { label: 'Show archived sessions', checked: archive, run: () => { archive = !archive; redraw(); } }]);
    filter.append(how);
  }

  const state = (s) => (s.asks.size ? 'asks' : s.busy ? 'busy' : s.unread ? 'unread' : '');
  const TITLE = { asks: 'Waiting for your permission', busy: 'Working', unread: 'Finished' };
  // Working sessions are marked by a light that travels around their box, not by a dot.
  const dot = (kind) => (kind && kind !== 'busy' ? [el('span', { className: `dot ${kind}`, title: TITLE[kind] })] : []);

  const orbit = (on) => (on ? [el('i', { className: 'orbit', ariaHidden: 'true' }, el('b'))] : []);

  function toggle(key) {
    if (!opened.delete(key)) opened.add(key);
    localStorage.setItem('opened', JSON.stringify([...opened]));
  }

  function draw(sessions, current, second = null) {
    // A session just opened must not be hidden by a filter that is still on.
    const now = current && !current.empty ? current.id : '';
    if (now && now !== last && only !== 'all' && !agentsOf(current).some((a) => a.id === only)) { only = 'all'; localStorage.setItem('only', only); }
    last = now;
    const pinned = marked('pinned'), archived = marked('archived'), groups = new Map(), top = { key: PINNED, cwd: 'Pinned', list: [] };
    for (const s of sessions) {
      if (s.empty || archived.has(markOf(s)) !== archive || (only !== 'all' && !agentsOf(s).some((a) => a.id === only))) continue;
      if (!archive && pinned.has(markOf(s))) { top.list.push(s); continue; }
      // Sessions in a worktree stay together with their project.
      const key = s.home.toLowerCase();
      if (!groups.has(key)) groups.set(key, { key, cwd: s.home, list: [] });
      groups.get(key).list.push(s);
    }
    const newest = (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''), byName = (a, b) => folderName(a.cwd).localeCompare(folderName(b.cwd), undefined, { sensitivity: 'base' });
    for (const g of [top, ...groups.values()]) g.list.sort(newest);
    const sorted = [...groups.values()].sort((a, b) => (recent && newest(a.list[0], b.list[0])) || byName(a, b));
    if (top.list.length) sorted.unshift(top);
    // Only drawn again when its content changes, so an open menu does not lose what it is attached to.
    const key = JSON.stringify([sorted.map((g) => [g.key, opened.has(g.key), full.has(g.key), g.list.map((s) => [s.id, s.title, state(s), agentsOf(s).length, s.branch, s.outside])]), current?.id, second?.id, only, recent, archive]);
    if (key === shown) return;
    shown = key;
    const redraw = () => draw(sessions, current, second);
    drawFilter(redraw);
    if (!sorted.length && archive) return node.replaceChildren(el('p', { className: 'none', textContent: 'No archived sessions.' }));
    if (!sorted.length && only !== 'all') return node.replaceChildren(el('p', { className: 'none', textContent: `No ${agents[only].name} sessions yet.` }));
    node.replaceChildren(...sorted.map((g) => {
      // Pinned sessions are always visible; that is the point of them.
      const pins = g === top, open = pins || archive || opened.has(g.key), rows = open ? (pins || full.has(g.key) ? g.list : g.list.slice(0, LIMIT)) : [];
      const worst = ['asks', 'busy', 'unread'].find((k) => g.list.some((s) => state(s) === k));
      const head = pins ? el('div', { className: 'group' }, el('span', { className: 'name', title: 'Pinned', textContent: 'Pinned' })) : el('div', { className: 'group', ariaBusy: String(!open && worst === 'busy') },
        el('button', { className: 'name', title: g.cwd, ariaExpanded: String(open), onclick: () => { toggle(g.key); redraw(); } }, el('span', { textContent: folderName(g.cwd) }), ...(placeOf(g.cwd) ? [el('small', { className: 'place', textContent: placeOf(g.cwd).name })] : []), icon(open ? 'down' : 'right')),
        ...(open ? [] : dot(worst)),
        el('button', { className: 'act', title: `New session in ${folderName(g.cwd)}`, ariaLabel: 'New session here', onclick: () => create(g.cwd) }, icon('plus')), ...orbit(!open && worst === 'busy'));
      const list = el('ul', {}, ...rows.map((s) => {
        const more = el('button', { className: 'act', title: 'More', ariaLabel: 'More' }, icon('more'));
        more.onclick = () => menu(more, actions(s));
        return el('li', { className: s === current ? 'current' : s === second ? 'beside' : '', ariaBusy: String(state(s) === 'busy') }, el('button', { className: 'open', textContent: s.title || 'New session', title: [s.title, ...(state(s) === 'busy' ? [TITLE.busy] : []), ...(pins ? [s.home] : []), ...(s.outside ? ['From Claude Desktop or a terminal'] : [])].join('\n'), onclick: (e) => (e.ctrlKey ? beside(s) : select(s)) }), ...(s.branch ? [el('span', { className: 'apart', title: `In its own worktree, on ${s.branch}` }, icon('branch'))] : []), el('small', { className: `who ${agentOf(s).id}`, title: agentsOf(s).length > 1 ? `Shared by ${agentsOf(s).map((a) => a.name).join(' and ')}` : '' }, ...(agentsOf(s).length > 1 ? [icon('swap')] : []), agentOf(s).name), ...dot(state(s)), more, ...orbit(state(s) === 'busy'));
      }));
      if (rows.length < g.list.length && open) list.append(el('li', {}, el('button', { className: 'open dim', textContent: `Show ${g.list.length - rows.length} more`, onclick: () => { full.add(g.key); redraw(); } })));
      return el('section', {}, head, list);
    }));
  }

  return { draw, reveal(cwd) { if (!opened.has(cwd.toLowerCase())) toggle(cwd.toLowerCase()); } };
}
