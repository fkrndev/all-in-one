// What survives when the app closes in the middle of something: running turns go on, drafts can be put aside, and sessions can sleep for a while.
import { el } from './render.js';
import { icon } from './icons.js';
import { menu } from './ui.js';
import { AUTO } from './tasks.js';

export const CUT_SHORT = 'The app was closed while you were working.';
/** After this many restarts in a row without a word from the user, something is wrong. */
const MOST = 3, FRESH = 12 * 3600_000;

/** The turns that run right now, as they are kept: whether one waits for the user, and the messages that wait in line. */
export function openTurns(sessions, markOf, agentOf = () => null) {
  return sessions.filter((s) => !s.helperOf && !s.empty && (s.busy || s.queue.length)).map((s) => ({
    mark: markOf(s), busy: s.busy, asks: s.asks.size > 0, chain: s.comebacks ?? 0,
    // Pictures are too large to keep.
    queue: s.queue.filter((m) => !m.auto && m.blocks.every((b) => b.type === 'text')).map((m) => m.text).slice(0, 20),
    // A message on its way that the agent does not have yet. The agent may not even know the session then, so what it takes to make one goes along.
    ...(s.unsent ? { unsent: s.unsent, cwd: s.cwd, agent: agentOf(s) } : {}),
  }));
}
/** What to do with a kept turn: `go` on by itself, `ask` the user first, or only put the `queue` back. */
export function verdict(turn, closedFor) {
  if (!turn.busy) return 'queue';
  return turn.asks || turn.chain >= MOST || closedFor > FRESH ? 'ask' : 'go';
}
export const goOnText = () => `${AUTO} ${CUT_SHORT} It is open again. Commands you had running were stopped with it, and the last one may or may not have finished. Look at the state of the files first, do not repeat what is already done, and then go on where you left off. If the work was already complete, just say so.`;

// ---- Long conversations ----

/** Tokens and time after which going on costs noticeably more: by then, the provider has forgotten what it had read. */
const HEAVY = 150_000, COLD = 3600_000;
/** Whether to offer a summary before going on. `size` is `{ used, at }`: the tokens in the conversation and when it was last used. */
export const heavy = (size, now = Date.now()) => Boolean(size && size.used >= HEAVY && now - size.at >= COLD);
/** The sizes of the conversations used last, with a new one. */
export const sized = (all, mark, size, most = 200) => Object.fromEntries([[mark, size], ...Object.entries(all).filter(([key]) => key !== mark)].sort((a, b) => b[1].at - a[1].at).slice(0, most));

// ---- Drafts put aside ----

/** Ctrl+S puts the draft aside; in an empty box it brings the latest one back, or shows all. */
export function stash({ store, box, button, failed }) {
  const all = () => store.get('stash', []);
  function draw() { const n = all().length; button.hidden = !n; button.title = button.ariaLabel = n === 1 ? 'One draft put aside (Ctrl+S)' : `${n} drafts put aside (Ctrl+S)`; button.lastChild.textContent = n > 1 ? String(n) : ''; }
  function keep(list) { try { store.set('stash', list); return true; } catch { return false; } finally { draw(); } }
  function take(at) {
    const list = all(), one = list[at];
    if (!one) return;
    // What is being written now is not lost: it takes the other one's place.
    const now = box.isEmpty() ? null : box.draft();
    if (keep([...(now ? [now] : []), ...list.filter((_, i) => i !== at)])) box.restore(one);
  }
  const words = (d) => (d.text.replace(/\s+/g, ' ').trim() || d.attachments.map((a) => a.name).join(', ')).slice(0, 70);
  function show() {
    menu(button, all().flatMap((d, i) => [{ label: words(d), note: d.attachments.length ? `${d.attachments.length} attached` : '', run: () => take(i) }]).concat(['-', { label: 'Delete all', danger: true, run: () => keep([]) }]));
  }
  button.append(icon('stack'), el('small'));
  button.onclick = show;
  draw();
  return {
    toggle() {
      if (box.isEmpty()) return all().length > 1 ? show() : take(0);
      if (keep([box.draft(), ...all()].slice(0, 50))) box.clear(); else failed('This draft is too large to put aside. Remove a picture and try again.');
    },
  };
}

// ---- Sessions that sleep ----

/** When each choice ends; `null` means until the user wakes it. */
export function naps(now = new Date()) {
  const at = (days, hour) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  return [['1 hour', now.getTime() + 3600_000], ['3 hours', now.getTime() + 3 * 3600_000], ...(now.getHours() < 18 ? [['This evening', at(0, 19)]] : []), ['Tomorrow morning', at(1, 9)], ['Next week', at(((8 - now.getDay()) % 7) || 7, 9)], ['Until I wake it', null]];
}
/** Splits the kept naps in those that go on and those that are over. Who needs the user, or has news, wakes early. */
export function awake(kept, needs, now = Date.now()) {
  const over = Object.entries(kept).filter(([mark, until]) => (until !== null && until <= now) || needs(mark)).map(([mark]) => mark);
  return { over, rest: Object.fromEntries(Object.entries(kept).filter(([mark]) => !over.includes(mark))) };
}
