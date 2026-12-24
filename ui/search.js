// Ctrl+K: finds sessions by title and folder right away, and then by what was said in them.
import { el } from './render.js';
import { dialog } from './ui.js';
import { rank } from './match.js';

const escaped = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const wordsIn = (query) => query.split(/\s+/).filter(Boolean);
const any = (words) => new RegExp(words.map(escaped).join('|'), 'gi');

/** The text in pieces, [piece, whether it is one of the words]. */
export function marked(text, words) {
  if (!words.length) return [[text, false]];
  const out = [];
  let at = 0;
  for (const m of text.matchAll(any(words))) { if (m.index > at) out.push([text.slice(at, m.index), false]); out.push([m[0], true]); at = m.index + m[0].length; }
  if (at < text.length) out.push([text.slice(at), false]);
  return out;
}

/** Turn `n` in which the found text was said, newest first; `null` when it is gone, for example after a revert. `read(n)` gives the updates of one turn. */
export async function turnOf(count, read, { user, exact }) {
  const flat = (x) => x.replace(/\s+/g, ' ').trim(), wanted = flat(exact), kind = user ? 'user_message_chunk' : 'agent_message_chunk';
  for (let n = count; n >= 0; n--) {
    const text = (await read(n)).filter((u) => u.sessionUpdate === kind).map((u) => u.content?.text ?? '').join('\n');
    if (flat(text).includes(wanted)) return n;
  }
  return null;
}

/** Colors the words in a message for a moment, and brings the first one into view. */
export function light(node, words) {
  const doc = node.ownerDocument, view = doc.defaultView, walk = doc.createTreeWalker(node, 4), ranges = [];
  while (words.length && walk.nextNode()) for (const m of walk.currentNode.data.matchAll(any(words))) {
    const range = doc.createRange();
    range.setStart(walk.currentNode, m.index);
    range.setEnd(walk.currentNode, m.index + m[0].length);
    ranges.push(range);
  }
  (ranges[0]?.startContainer.parentElement ?? node).scrollIntoView({ block: 'center' });
  if (!ranges.length) return;
  const found = new view.Highlight(...ranges);
  view.CSS.highlights.set('found', found);
  setTimeout(() => { if (view.CSS.highlights.get('found') === found) view.CSS.highlights.delete('found'); }, 8000);
}

const LEAST = 2, PAUSE = 180;

/**
 * `rows`: { id, label, hint, run }, newest first. `find(query)` gives what was said, by session: Map of id to { text, count, … };
 * `open(id, hit, words)` goes to that message.
 */
export const searchDialog = ({ rows, find, open }) => dialog((form, done) => {
  const field = el('input', { type: 'search', placeholder: 'Search titles, folders and messages', ariaLabel: 'Search sessions', autofocus: true });
  const list = el('div', { className: 'menu-list' });
  let hits = new Map(), turn = 0, waiting = false, failed = null, timer = null;
  const go = (run) => () => { done(null); run(); };
  function draw() {
    const words = wordsIn(field.value), named = rank(rows, field.value.trim(), (r) => `${r.label} ${r.hint}`, 50), said = rows.filter((r) => hits.has(r.id));
    list.replaceChildren(
      ...named.map((r) => el('button', { type: 'button', onclick: go(r.run) }, el('span', { textContent: r.label }), el('small', { textContent: r.hint }))),
      ...(said.length ? [el('h4', { textContent: 'In messages' })] : []),
      ...said.map((r) => { const hit = hits.get(r.id); return el('button', { type: 'button', className: 'found-row', onclick: go(() => open(r.id, hit, words)) },
        el('span', { textContent: r.label }), el('small', { textContent: [hit.count > 1 && `${hit.count} messages`, r.hint].filter(Boolean).join(' · ') }),
        el('p', {}, `${hit.user ? 'You' : hit.agent === 'devin' ? 'Devin' : 'Claude'}: `, ...marked(hit.text.replace(/\*\*|`|(^|\s)#+ /g, '$1'), words).map(([text, on]) => (on ? el('mark', { textContent: text }) : text)))); }),
      ...(waiting ? [el('p', { className: 'note', textContent: 'Searching messages…' })] : failed ? [el('p', { className: 'note error', textContent: failed })] : named.length + said.length ? [] : [el('p', { className: 'note', textContent: 'Nothing found.' })]));
  }
  field.oninput = () => {
    const mine = ++turn, query = field.value.trim();
    clearTimeout(timer);
    failed = null;
    waiting = query.length >= LEAST;
    if (!waiting) hits = new Map();
    draw();
    if (waiting) timer = setTimeout(async () => {
      const found = await find(query).catch((e) => { failed = String(e); return new Map(); });
      if (mine !== turn) return;
      hits = found;
      waiting = false;
      draw();
    }, PAUSE);
  };
  // The first button may still change while messages are searched, but titles stay on top.
  form.onsubmit = (e) => { e.preventDefault(); list.querySelector('button')?.click(); };
  form.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [field, ...list.querySelectorAll('button')];
    if (!step) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, all.indexOf(form.ownerDocument.activeElement) + step))]?.focus();
  };
  form.className = 'search';
  form.append(field, list);
  draw();
  find('').catch(() => {});
});
