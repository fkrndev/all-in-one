// The list of sessions per folder.
import { el } from './render.js';
import { icon } from './icons.js';
import { logo, signs } from './logos.js';
import { menu } from './ui.js';
import { agents, agentOf, agentsOf } from './agents.js';
import { placeOf } from './place.js';
import { carry } from './carry.js';

const LIMIT = 10;
export const folderName = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const PINNED = '*pinned', ACTIVE = '*active', ASLEEP = '*asleep', DAY = 86_400_000;
/** Pins and the archive belong to the conversation, even when its agent changes. */
export const markOf = (s) => s.link?.id ?? s.id;

/** Sessions the user put in order keep their places; those that came later stand above them, newest first. */
export function arranged(list, order = []) {
  const at = new Map(order.map((id, i) => [id, i])), known = (s) => at.has(markOf(s));
  return [...list.filter((s) => !known(s)), ...list.filter(known).sort((a, b) => at.get(markOf(a)) - at.get(markOf(b)))];
}

/** The list with `id` before `target`, or at the end without one. */
export function before(list, id, target) {
  const rest = list.filter((x) => x !== id), at = target === undefined || target === id ? -1 : rest.indexOf(target);
  if (target === id) return list;
  rest.splice(at < 0 ? rest.length : at, 0, id);
  return rest;
}

/**
 * Forks stand under the session they came from, as `{ s, depth, kids }`; `parents` gives the mark of that session. One whose session is not
 * in the list stands by itself. `closed` holds the sessions whose forks are folded away, unless one of them is `shown`.
 */
export function nested(list, parents, closed = new Set(), shown = null) {
  const here = new Map(list.map((s) => [markOf(s), s])), under = new Map(), out = [], seen = new Set();
  for (const s of list) { const p = parents[markOf(s)]; if (p !== markOf(s) && here.has(p)) under.set(p, [...(under.get(p) ?? []), s]); }
  const all = (s, found = []) => { for (const k of under.get(markOf(s)) ?? []) if (!found.includes(k)) { found.push(k); all(k, found); } return found; };
  const add = (s, depth) => {
    if (seen.has(s)) return;
    seen.add(s);
    const kids = all(s), folded = closed.has(markOf(s)) && !kids.includes(shown);
    out.push({ s, depth: Math.min(depth, 2), kids, folded: kids.length > 0 && folded });
    if (folded) for (const k of kids) seen.add(k); else for (const k of under.get(markOf(s)) ?? []) add(k, depth + 1);
  };
  for (const s of list) if (!here.has(parents[markOf(s)]) || parents[markOf(s)] === markOf(s)) add(s, 0);
  // A circle has no beginning; nothing may get lost.
  for (const s of list) add(s, 0);
  return out;
}

/** What the user is busy with: it works, wants something, was not looked at yet, or got a message in the last day. `left` holds what they took out, until it is used again. */
export function isActive(s, state, left = {}, now = Date.now()) {
  if (state) return true;
  return Boolean(s.updatedAt) && now - Date.parse(s.updatedAt) < DAY && !(left[markOf(s)] >= s.updatedAt);
}

export function sidebar({ node, filter, select, beside, create, actions, marked, background = () => [], openTasks, naps = () => ({}) }) {
  const opened = new Set(JSON.parse(localStorage.getItem('opened') ?? '[]')), full = new Set();
  let shown = '', only = localStorage.getItem('only') ?? 'all', last = '';
  let recent = localStorage.getItem('folders-by') === 'recent', archive = false;

  /** The user's own order per folder: { folder: [conversation, …] }. */
  let orders = JSON.parse(localStorage.getItem('session-order') ?? '{}'), held = null, redrawn = () => {};
  let left = JSON.parse(localStorage.getItem('active-left') ?? '{}'), collected = localStorage.getItem('active') !== 'off';
  function leave(s) {
    // Older ones would have left by themselves.
    left = { ...Object.fromEntries(Object.entries(left).filter(([, at]) => Date.now() - Date.parse(at) < DAY)), [markOf(s)]: s.updatedAt };
    localStorage.setItem('active-left', JSON.stringify(left));
    redrawn();
  }
  let parents = JSON.parse(localStorage.getItem('forks') ?? '{}');
  const folded = new Set(JSON.parse(localStorage.getItem('forks-folded') ?? '[]'));
  function fold(s) { const id = markOf(s); if (!folded.delete(id)) folded.add(id); localStorage.setItem('forks-folded', JSON.stringify([...folded])); redrawn(); }
  function arrange(next) { orders = next; localStorage.setItem('session-order', JSON.stringify(orders)); redrawn(); }
  /** Puts `s` before the session with that mark, or at the end. */
  function place(g, s, target) {
    const seen = g.list.map(markOf), next = before(seen, markOf(s), target);
    if (next.every((id, i) => id === seen[i])) return;
    // With a filter on, the sessions out of sight keep their places as well.
    const visible = new Set(seen), rest = [...next];
    arrange({ ...orders, [g.key]: g.all.map((id) => (visible.has(id) ? rest.shift() : id)) });
  }
  /** The session a fork stands under in this list, or null. */
  const over = (g, s) => { const p = parents[markOf(s)]; return p !== markOf(s) && g.list.some((x) => markOf(x) === p) ? p : null; };

  /** The list may be drawn anew meanwhile, so the drag follows the session. Escape puts it back. */
  function drag(e, key, s) {
    if (e.button || e.ctrlKey || key === ASLEEP) return;
    const was = { orders, parents }, mark = markOf(s), parent = parents[mark];
    let latest = null, scrolling = null;
    const back = () => { if (orders === was.orders && parents === was.parents) return; parents = was.parents; arrange(was.orders); };
    function follow(m) {
      const rows = [...node.querySelectorAll('li')].filter((li) => li.group?.key === key && li.session), group = rows[0]?.group;
      if (!group) return false;
      const box = (li) => li.getBoundingClientRect(), first = box(rows[0]).top, end = box(rows.at(-1)).bottom;
      // A session belongs to its folder, so it cannot land among those of another one.
      if (m.clientY < first - 30 || m.clientY > end + 30) { back(); return `Stays in ${folderName(group.cwd)}`; }
      const own = new Set([s, ...group.tree.get(s)?.kids ?? []]), blocks = [];
      // A session and its forks are one piece: others go above or below all of it.
      for (const li of rows) { if (own.has(li.session)) continue; const r = box(li); if (!group.tree.get(li.session).depth || !blocks.length) blocks.push({ mark: markOf(li.session), top: r.top, bottom: r.bottom, rows: [li] }); else { blocks.at(-1).bottom = r.bottom; blocks.at(-1).rows.push(li); } }
      const home = blocks.find((b) => b.rows.some((li) => markOf(li.session) === parent));
      if (home) {
        const inside = m.clientY > home.top && m.clientY < Math.max(home.bottom, ...rows.filter((li) => li.session === s && over(group, s)).map((li) => box(li).bottom)) + 6;
        if (inside !== Boolean(over(group, s))) { parents = { ...parents }; if (inside) parents[mark] = parent; else delete parents[mark]; }
        if (inside) {
          const next = home.rows.filter((li) => parents[markOf(li.session)] === parent).find((li) => { const r = box(li); return m.clientY <= r.top + r.height / 2; });
          place(group, s, next ? markOf(next.session) : blocks[blocks.indexOf(home) + 1]?.mark);
          return redrawn();
        }
      }
      place(group, s, blocks.find((b) => m.clientY <= (b.top + b.bottom) / 2)?.mark);
      redrawn();
    }
    carry(e, {
      row: e.currentTarget.closest('li'), text: s.title || 'New session',
      begin() {
        held = { s, key }; redrawn();
        // At the edge the list goes on by itself, also while the pointer rests.
        scrolling = setInterval(() => { if (!latest) return; const r = node.getBoundingClientRect(), by = latest.clientY < r.top + 28 ? -9 : latest.clientY > r.bottom - 28 ? 9 : 0, at = node.scrollTop; if (!by) return; node.scrollTop += by; if (node.scrollTop !== at) follow(latest); }, 30);
      },
      move(m) { latest = m; return follow(m); },
      end(cancelled) { clearInterval(scrolling); held = null; if (cancelled) back(); localStorage.setItem('forks', JSON.stringify(parents)); redrawn(); },
    });
  }

  /** The All / Devin / Claude buttons above the list. */
  function choose(id, redraw) {
    only = id;
    localStorage.setItem('only', id);
    redraw();
  }
  function drawFilter(redraw) {
    filter.replaceChildren(...[{ id: 'all', name: 'All' }, ...Object.values(agents)].map((a) => el('button', { type: 'button', title: a.id === 'all' ? 'Sessions of all agents' : `Sessions that ${a.name} has now`, ariaLabel: a.name, ariaPressed: String(a.id === only), onclick: () => choose(a.id, redraw) }, a.id === 'all' ? a.name : logo(a.id))));
    const how = el('button', { type: 'button', className: 'how', title: 'Sort and archive', ariaLabel: 'Sort and archive', ariaPressed: String(archive) }, icon('sort'));
    const by = (value) => { recent = value; localStorage.setItem('folders-by', value ? 'recent' : 'name'); redraw(); };
    how.onclick = () => menu(how, [
      { label: 'Folders by name', checked: !recent, run: () => by(false) }, { label: 'Folders by last activity', checked: recent, run: () => by(true) }, '-',
      ...(Object.keys(orders).length ? [{ label: 'Sessions newest first again', hint: 'Forgets the order you dragged them into', run: () => arrange({}) }, '-'] : []),
      { label: 'Show active sessions on top', hint: 'Sessions that work, need you, or were used in the last 24 hours, from every folder', checked: collected, run: () => { collected = !collected; localStorage.setItem('active', collected ? 'on' : 'off'); redraw(); } },
      { label: 'Show archived sessions', checked: archive, run: () => { archive = !archive; redraw(); } }]);
    filter.append(how);
  }

  const state = (s) => (s.asks.size ? 'asks' : s.busy ? 'busy' : s.unread ? 'unread' : '');
  const TITLE = { asks: 'Waiting for your permission', busy: 'Working', unread: 'Finished' };
  // Working sessions are marked by a light that travels around their box, not by a dot.
  const dot = (kind) => (kind && kind !== 'busy' ? [el('span', { className: `dot ${kind}`, title: TITLE[kind] })] : []);

  /** What still runs or is waited for in the background, also while the agent itself is quiet. */
  const behind = (list, run) => {
    const names = list.flatMap(background);
    if (!names.length) return [];
    return [el('button', { className: 'behind', title: [`${names.length} in the background:`, ...names.slice(0, 8).map((x) => (x.length > 80 ? `${x.slice(0, 80)}…` : x)), ...(names.length > 8 ? [`and ${names.length - 8} more`] : [])].join('\n'), ariaLabel: `${names.length} in the background`, onclick: run }, icon('stack'), String(names.length))];
  };

  const orbit = (on) => (on ? [el('i', { className: 'orbit', ariaHidden: 'true' }, el('b'))] : []);

  function toggle(key) {
    if (!opened.delete(key)) opened.add(key);
    localStorage.setItem('opened', JSON.stringify([...opened]));
  }

  function draw(sessions, current, second = null) {
    // A session just opened must not be hidden by a filter that is still on.
    const now = current && !current.empty ? current.id : '';
    if (now && now !== last && only !== 'all' && agentOf(current).id !== only) { only = 'all'; localStorage.setItem('only', only); }
    last = now;
    const pinned = marked('pinned'), archived = marked('archived'), asleep = naps(), sleeping = { key: ASLEEP, cwd: 'Snoozed', list: [] }, groups = new Map(), top = { key: PINNED, cwd: 'Pinned', list: [] }, active = { key: ACTIVE, cwd: 'Active', list: [] }, everyone = new Map();
    for (const s of sessions) {
      if (s.empty || archived.has(markOf(s)) !== archive) continue;
      if (!archive && markOf(s) in asleep) { if (only === 'all' || agentOf(s).id === only) sleeping.list.push(s); continue; }
      const home = !archive && pinned.has(markOf(s)) ? PINNED : s.home.toLowerCase();
      everyone.set(home, [...(everyone.get(home) ?? []), s]);
      if ((only !== 'all' && agentOf(s).id !== only)) continue;
      if (!archive && pinned.has(markOf(s))) { top.list.push(s); continue; }
      // These stay in their folder as well.
      if (!archive && collected && isActive(s, state(s) || (background(s).length ? 'behind' : ''), left)) active.list.push(s);
      // Sessions in a worktree stay together with their project.
      const key = s.home.toLowerCase();
      if (!groups.has(key)) groups.set(key, { key, cwd: s.home, list: [] });
      groups.get(key).list.push(s);
    }
    const newest = (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''), byName = (a, b) => folderName(a.cwd).localeCompare(folderName(b.cwd), undefined, { sensitivity: 'base' });
    for (const g of [top, active, sleeping, ...groups.values()]) g.list.sort(newest);
    everyone.set(ACTIVE, [...active.list]);
    const sorted = [...groups.values()].sort((a, b) => (recent && newest(a.list[0], b.list[0])) || byName(a, b));
    for (const g of [top, active, sleeping, ...sorted]) { g.list = arranged(g.list, orders[g.key]); g.all = arranged((everyone.get(g.key) ?? []).sort(newest), orders[g.key]).map(markOf); g.whole = g.list; g.tree = new Map(nested(g.list, parents, folded, current).map((x) => [x.s, x])); g.list = [...g.tree.keys()]; }
    if (active.list.length) sorted.unshift(active);
    if (top.list.length) sorted.unshift(top);
    if (sleeping.list.length) sorted.push(sleeping);
    // Only drawn again when its content changes, so an open menu does not lose what it is attached to.
    const key = JSON.stringify([sorted.map((g) => [g.key, opened.has(g.key), full.has(g.key), g.list.map((s) => [s.id, s.title, state(s), agentsOf(s).length, s.branch, s.outside, background(s), g.tree.get(s).depth, g.tree.get(s).folded, g.tree.get(s).kids.map((k) => [state(k), background(k)])])]), current?.id, second?.id, only, recent, archive, held && [held.key, markOf(held.s)], Object.keys(orders).length > 0]);
    const redraw = redrawn = () => draw(sessions, current, second);
    if (key === shown) return;
    shown = key;
    drawFilter(redraw);
    if (!sorted.length && archive) return node.replaceChildren(el('p', { className: 'none', textContent: 'No archived sessions.' }));
    if (!sorted.length && only !== 'all') return node.replaceChildren(el('p', { className: 'none', textContent: `No ${agents[only].name} sessions yet.` }));
    node.replaceChildren(...sorted.map((g) => {
      // Pinned sessions are always visible; that is the point of them.
      const pins = g === top, lively = g === active, open = pins || archive || opened.has(g.key) !== lively, rows = open ? (pins || full.has(g.key) ? g.list : g.list.slice(0, LIMIT)) : [];
      const worst = ['asks', 'busy', 'unread'].find((k) => g.whole.some((s) => state(s) === k));
      const head = pins ? el('div', { className: 'group' }, el('span', { className: 'name', title: 'Pinned', textContent: 'Pinned' })) : el('div', { className: 'group', ariaBusy: String(!open && worst === 'busy') },
        el('button', { className: 'name', title: lively ? 'Working, waiting for you, or used in the last 24 hours. They are in their folders too' : g === sleeping ? 'Out of sight until their time comes, or until they need you' : g.cwd, ariaExpanded: String(open), onclick: () => { toggle(g.key); redraw(); } }, el('span', { textContent: folderName(g.cwd) }), ...(placeOf(g.cwd) ? [el('small', { className: 'place', textContent: placeOf(g.cwd).name })] : []), icon(open ? 'down' : 'right')),
        ...(open ? [] : [...behind(g.whole, () => { toggle(g.key); redraw(); }), ...dot(worst)]),
        ...(lively || g === sleeping ? [] : [el('button', { className: 'act', title: `New session in ${folderName(g.cwd)}`, ariaLabel: 'New session here', onclick: () => create(g.cwd) }, icon('plus'))]), ...orbit(!open && worst === 'busy'));
      const list = el('ul', {}, ...rows.map((s, at) => {
        const more = el('button', { className: 'act', title: 'More', ariaLabel: 'More' }, icon('more'));
        more.onclick = () => menu(more, [...(lively && !state(s) && !background(s).length ? [{ label: 'Remove from Active', hint: 'It stays in its folder, and comes back when you use it again', run: () => leave(s) }, '-'] : []), ...actions(s)]);
        const { depth, kids, folded: shut } = g.tree.get(s), hidden = shut ? kids : [], kid = ['asks', 'busy', 'unread'].find((k) => hidden.some((x) => state(x) === k));
        // Lines lead from a session to its forks: whether another one of the same level follows decides how far down they go.
        const goes = (level) => { for (const x of rows.slice(at + 1)) { const d = g.tree.get(x).depth; if (d <= level) return d === level; } return false; };
        const row = el('li', { className: `${depth ? `fork deep-${depth} ${goes(depth) ? '' : 'ends '}` : ''}${kids.length ? 'forked ' : ''}${s === current ? 'current' : s === second ? 'beside' : ''}${s === held?.s && g.key === held.key ? ' held' : ''}`, ariaBusy: String(state(s) === 'busy') }, el('button', { className: 'open', textContent: s.title || 'New session', title: [s.title, ...(depth ? [`Forked from “${rows.slice(0, at).findLast((x) => markOf(x) === parents[markOf(s)])?.title || 'another session'}”`] : []), ...(state(s) === 'busy' ? [TITLE.busy] : []), ...(pins || lively ? [s.home] : []), ...(s.outside ? ['From Claude Desktop or a terminal'] : [])].join('\n'), onclick: (e) => (e.ctrlKey ? beside(s) : select(s)) }), ...(kids.length ? [el('button', { className: 'forks', title: shut ? `Show ${kids.length} ${kids.length === 1 ? 'fork' : 'forks'}` : 'Hide its forks', ariaLabel: 'Forks', ariaExpanded: String(!shut), onclick: () => fold(s) }, icon(shut ? 'right' : 'down'), String(kids.length))] : []), ...(s.branch ? [el('span', { className: 'apart', title: `In its own worktree, on ${s.branch}` }, icon('branch'))] : []), ...behind([s, ...hidden], () => openTasks(s)), ...dot(state(s) || (kid === 'busy' ? '' : kid)), ...(only !== 'all' && agentsOf(s).length < 2 ? [] : [signs(agentsOf(s), agentsOf(s).length > 1 ? `Shared by ${agentsOf(s).map((a) => a.name).join(' and ')}. ${agentOf(s).name} is ${state(s) === 'busy' ? 'working' : 'active'} now` : agentOf(s).name, agentOf(s))]), more, ...orbit(state(s) === 'busy'));
        if (depth > 1 && goes(1)) row.append(el('i', { className: 'thread', ariaHidden: 'true' }));
        Object.assign(row, { session: s, group: g });
        const name = row.querySelector('.open');
        name.onpointerdown = (e) => drag(e, g.key, s);
        name.onkeydown = (e) => {
          const step = e.altKey && { ArrowUp: -1, ArrowDown: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const same = g.list.filter((x) => over(g, x) === over(g, s)), at = same.indexOf(s);
          if (!same[at + step]) return;
          place(g, s, step < 0 ? markOf(same[at - 1]) : same[at + 2] && markOf(same[at + 2]));
          [...node.querySelectorAll('li')].find((li) => li.session === s && li.group.key === g.key)?.querySelector('.open').focus();
        };
        return row;
      }));
      if (rows.length < g.list.length && open) list.append(el('li', {}, el('button', { className: 'open dim', textContent: `Show ${g.list.length - rows.length} more`, onclick: () => { full.add(g.key); redraw(); } })));
      return el('section', {}, head, list);
    }));
  }

  /** A conversation got another ID, for example when the other agent joined it. */
  function renamed(from, to) { parents = Object.fromEntries(Object.entries(parents).map(([k, p]) => [k === from ? to : k, p === from ? to : p])); localStorage.setItem('forks', JSON.stringify(parents)); for (const list of Object.values(orders)) { const i = list.indexOf(from); if (i >= 0) list[i] = to; } localStorage.setItem('session-order', JSON.stringify(orders)); }

  /** `child` was forked from `parent`. */
  function forked(child, parent) { parents = { ...parents, [markOf(child)]: markOf(parent) }; folded.delete(markOf(parent)); localStorage.setItem('forks', JSON.stringify(parents)); localStorage.setItem('forks-folded', JSON.stringify([...folded])); }

  return { draw, forked, moved: renamed, reveal(cwd) { if (!opened.has(cwd.toLowerCase())) toggle(cwd.toLowerCase()); } };
}
