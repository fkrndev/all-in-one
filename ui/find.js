// Ctrl+F: finds words in the messages of the conversation on the screen, also in the part that is not drawn.
import { el } from './render.js';
import { icon } from './icons.js';
import { isAuto } from './tasks.js';

const PAUSE = 150;
const flat = (x) => x.replace(/\s+/g, ' ').trim();
/** Text without the marks of Markdown, as it looks on the screen. */
const looks = (x) => flat(x.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/\*\*|__|`+|^\s*(?:#{1,6}|>|[-*+])\s+/gm, ''));

/** The messages of a conversation in order: { n, user, exact }, where `n` is the turn as history.read counts it. */
export function messages(turns) {
  const out = [];
  turns.forEach((updates, n) => {
    let last = null;
    for (const u of updates) {
      const user = u.sessionUpdate === 'user_message_chunk';
      if (!user && u.sessionUpdate !== 'agent_message_chunk') { last = null; continue; }
      if (u.content?.type !== 'text' || (user && isAuto(u.content.text))) continue;
      if (last && last.user === user) last.exact += (user ? '\n' : '') + u.content.text;
      else out.push((last = { n, user, exact: u.content.text }));
    }
  });
  return out;
}
/** Those with the words, by everyone or by `who`: 'user' or 'agent'. */
export function matching(list, query, who = 'all') {
  const wanted = flat(query).toLowerCase();
  return wanted ? list.filter((m) => (who === 'all' || m.user === (who === 'user')) && (looks(m.exact).toLowerCase().includes(wanted) || flat(m.exact).toLowerCase().includes(wanted))) : [];
}

/** `session()` is the one on the screen, `show(s, hit, words)` brings a message into view, `closed()` gives the focus back. */
export function finder({ node, session, show, closed }) {
  const field = el('input', { type: 'search', placeholder: 'Find in this session', ariaLabel: 'Find in this session' }), count = el('small', { role: 'status' });
  const button = (name, title, onclick) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick }, icon(name));
  const older = button('up', 'Older (Enter)', () => step(-1)), newer = button('down', 'Newer (Shift+Enter)', () => step(1));
  const who = el('select', { ariaLabel: 'Whose messages', onchange: () => look() }, ...[['all', 'All messages'], ['user', 'Mine'], ['agent', 'From the agent']].map(([value, textContent]) => el('option', { value, textContent })));
  let hits = [], at = -1, s = null, turn = 0, timer = null;
  node.append(field, who, count, older, newer, button('close', 'Close (Esc)', close));

  function say() {
    older.disabled = at <= 0;
    newer.disabled = at < 0 || at >= hits.length - 1;
    count.textContent = !field.value.trim() ? '' : hits.length ? `${at + 1} of ${hits.length}` : 'Nothing found';
  }
  /** Starts with the latest one, as that is what someone usually looks for. */
  async function look() {
    const mine = ++turn, query = field.value;
    clearTimeout(timer);
    const list = [];
    if (query.trim() && s.past) for (let n = 0; n <= s.past.count; n++) { list.push(await s.past.read(n, n + 1)); if (mine !== turn) return; }
    hits = matching(messages(list), query, who.value);
    at = hits.length - 1;
    say();
    if (at >= 0) await go(mine);
  }
  async function go(mine = ++turn) {
    const box = document.activeElement;
    await show(s, hits[at], [flat(field.value)]).catch(() => {});
    // Showing it must not take the focus away from the field.
    if (mine === turn && !node.hidden && node.contains(box)) box.focus();
  }
  function step(by) { if (hits[at + by]) { at += by; say(); go(); } }
  function close() {
    if (node.hidden) return;
    turn++;
    clearTimeout(timer);
    node.hidden = true;
    s = null;
    hits = [];
    CSS.highlights?.delete('found');
    closed();
  }
  field.oninput = () => { clearTimeout(timer); timer = setTimeout(look, PAUSE); };
  node.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key === 'Enter' && e.target === field) { e.preventDefault(); step(e.shiftKey ? 1 : -1); }
  };
  return {
    open() {
      s = session();
      if (!s) return;
      node.hidden = false;
      field.focus();
      field.select();
      if (field.value.trim()) look(); else { at = -1; hits = []; say(); }
    },
    /** Another conversation is on the screen now. */
    left(now) { if (s && s !== now) close(); },
  };
}
