// All sessions at a glance: what each one does, waits for, or wants from the user.
import { el } from './render.js';
import { icon } from './icons.js';
import { agentOf } from './agents.js';

const DAY = 86_400_000;
const COLUMNS = [['asks', 'Needs you'], ['busy', 'Working'], ['behind', 'Waiting in the background'], ['done', 'Finished']];

/** Where a session belongs, or null when it was not used in the last day. `background` is how many things still run for it. */
export function column(s, background, now = Date.now()) {
  if (s.asks.size) return 'asks';
  if (s.busy) return 'busy';
  if (background) return 'behind';
  return s.unread || (s.updatedAt && now - Date.parse(s.updatedAt) < DAY) ? 'done' : null;
}

export function board({ sessions, background, select, folderName }) {
  const node = el('div', { className: 'page board' });
  let shown = '';
  function card(s) {
    const steps = s.todo?.entries ?? [], done = steps.filter((e) => e.status === 'completed').length, now = steps.find((e) => e.status === 'in_progress') ?? steps.find((e) => e.status === 'pending'), behind = background(s), last = s.lastText?.trim().split(/\n\s*\n/).pop() ?? '';
    return el('button', { type: 'button', className: `card ${s.unread ? 'unread' : ''}`, onclick: () => select(s) },
      el('span', { className: 'card-head' }, el('strong', { textContent: s.title || 'New session' }), el('small', { className: `who ${agentOf(s).id}`, textContent: agentOf(s).name })), el('small', { textContent: folderName(s.home) }),
      ...(now ? [el('span', { className: 'card-steps' }, el('b', { textContent: `${done}/${steps.length}` }), ` ${now.content}`)] : []),
      ...(behind.length ? [el('span', { className: 'card-behind' }, icon('stack'), behind.length > 1 ? `${behind[0]} and ${behind.length - 1} more` : behind[0])] : []),
      ...(!now && last && !s.busy ? [el('p', { textContent: last.replace(/[*_`#>]/g, '').slice(0, 220) })] : []));
  }
  function draw() {
    if (!node.isConnected && shown) return;
    const all = sessions(), groups = COLUMNS.map(([id, name]) => [name, all.filter((s) => column(s, background(s).length) === id).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))]);
    const key = JSON.stringify(groups.map(([, list]) => list.map((s) => [s.id, s.title, s.unread, s.todo, background(s), s.busy ? 0 : s.lastText])));
    if (key === shown) return;
    shown = key;
    node.replaceChildren(el('h2', { textContent: 'Board' }), el('div', { className: 'columns' }, ...groups.map(([name, list]) => el('section', {}, el('h3', {}, name, el('small', { textContent: String(list.length) })), ...(list.length ? list.map(card) : [el('p', { className: 'note', textContent: 'Nothing here.' })])))));
  }
  return { draw, open() { shown = ''; draw(); return node; } };
}
