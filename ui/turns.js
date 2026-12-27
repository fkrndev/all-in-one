// The end of every turn: a card with the changed files, buttons below the answer, and a suggestion for the next step.
import { el } from './render.js';
import { clipboard } from './ui.js';
import { icon } from './icons.js';
import { folderName } from './sidebar.js';
import { counts } from './summary.js';

const FEW = 6, KEEP = 30, CODE = /\.(m?[jt]sx?|rs|py|go|java|kt|cs|cpp|c|h|rb|php|lua|sh|ps1|html|css|scss|json|toml|ya?ml|sql|vue|svelte)$/i;

/** For folders without git: only what the agent changed with its editing tools, according to its steps. */
export function fromTools(tools, cwd) {
  const files = new Map(), root = `${cwd.toLowerCase()}\\`;
  for (const t of tools) for (const c of t.status === 'completed' ? t.content ?? [] : []) {
    if (c.type !== 'diff' || !c.path) continue;
    const full = c.path.replaceAll('/', '\\'), path = full.toLowerCase().startsWith(root) ? full.slice(root.length) : full, n = counts([{ content: [c] }]), old = files.get(path);
    files.set(path, { path, kind: old?.kind ?? (c.oldText == null ? 'new' : 'modified'), added: (old?.added ?? 0) + n.added, removed: (old?.removed ?? 0) + n.removed });
  }
  return [...files.values()];
}

/** The length of a file's green and red bars, compared with the file that changed most. */
export function bars({ added, removed }, most) {
  const width = (n) => (n ? Math.max(3, Math.round((n / most) * 28)) : 0);
  return [width(added), width(removed)];
}

/** The time of a message: with the day when it was not today, with the date after a week or in another month, and with the year when that is another one. */
export function stamp(at, now) {
  const a = new Date(at), b = new Date(now), clock = `${String(a.getHours()).padStart(2, '0')}:${String(a.getMinutes()).padStart(2, '0')}`, part = (options) => a.toLocaleDateString('en-GB', options);
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((midnight(b) - midnight(a)) / 86_400_000);
  if (days === 0) return clock;
  if (a.getFullYear() !== b.getFullYear()) return `${part({ day: 'numeric', month: 'short', year: 'numeric' })}, ${clock}`;
  if (a.getMonth() !== b.getMonth() || days > 6 || days < 0) return `${part({ weekday: 'short', day: 'numeric', month: 'short' })}, ${clock}`;
  return `${days === 1 ? 'Yesterday' : part({ weekday: 'long' })}, ${clock}`;
}
/** Shows it in `node`, and keeps it right when the day changes. */
export function timed(node, at) {
  if (!at) return node;
  node.dataset.at = at;
  node.textContent = stamp(at, Date.now());
  node.title = new Date(at).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' });
  return node;
}

/** Records of turns per conversation, so the cards are there again when a session reopens. `n` is the number of the user's message. */
export function turnStore(store) {
  const all = () => store.get('turns', {}), rooms = () => store.get('turn-rooms', {});
  return {
    of: (key) => all()[key] ?? [],
    put(key, turn) { const rest = (all()[key] ?? []).filter((t) => t.n < turn.n); store.set('turns', { ...all(), [key]: [...rest, turn].slice(-KEEP) }); },
    /** The name its records have in git; there can be several when the conversation moved between agents. */
    room(key, name) { const known = rooms()[key] ?? []; if (!known.includes(name)) store.set('turn-rooms', { ...rooms(), [key]: [...known, name] }); },
    move(from, to) {
      if (from === to) return;
      const { [from]: list, ...rest } = all(), { [from]: names, ...others } = rooms();
      if (list) store.set('turns', { ...rest, [to]: list });
      if (names) store.set('turn-rooms', { ...others, [to]: [...new Set([...(others[to] ?? []), ...names])] });
    },
    /** The result is the places that have to be cleaned up. */
    drop(key) {
      const { [key]: list, ...rest } = all(), { [key]: names = [], ...others } = rooms();
      if (list) store.set('turns', rest);
      if (names.length) store.set('turn-rooms', others);
      return names;
    },
  };
}

export function turnView({ openFile, openChanges, swap, fork, speak, pins, aside }) {
  const sum = (files, key) => files.reduce((n, f) => n + (f[key] ?? 0), 0);

  function card(s, turn) {
    const { files } = turn, most = Math.max(1, ...files.map((f) => Math.max(f.added ?? 0, f.removed ?? 0))), rows = el('div', { className: 'turn-rows' });
    const row = (f) => {
      const [plus, minus] = bars(f, most), gone = f.kind === 'deleted';
      const node = el('button', { type: 'button', className: 'turn-row', title: `${f.path}${f.added === null ? '' : `  +${f.added} −${f.removed}`}`, disabled: gone, onclick: () => openFile(s, f.path) }, icon(CODE.test(f.path) ? 'code' : 'note'), el('span', { className: 'turn-name', textContent: folderName(f.path) }),
        ...(gone || f.kind === 'new' ? [el('b', { className: gone ? 'minus' : 'plus', textContent: gone ? 'D' : 'A', title: gone ? 'Deleted' : 'New' })] : []), el('span', { className: 'space' }),
        ...(f.added === null ? [el('small', { textContent: 'binary' })] : [el('span', { className: 'bars' }, el('i', { className: 'plus', style: `width: ${plus}px` }), el('i', { className: 'minus', style: `width: ${minus}px` }))]));
      if (!gone) node.dataset.file = f.path;
      return node;
    };
    const show = (all) => rows.replaceChildren(...(all ? files : files.slice(0, FEW)).map(row), ...(all || files.length <= FEW ? [] : [el('button', { type: 'button', className: 'turn-row dim', textContent: `Show ${files.length - FEW} more`, onclick: () => show(true) })]));
    show(false);
    const node = el('div', { className: 'turn-card' }), added = sum(files, 'added'), removed = sum(files, 'removed');
    const back = el('button', { type: 'button', textContent: turn.undone ? 'Redo' : 'Undo', title: turn.undone ? 'Bring these file changes back' : 'Put these files back to how they were before this message. The conversation stays', onclick: () => swap(s, turn, () => { node.replaceWith(card(s, turn)); }) });
    node.append(el('div', { className: 'turn-head' }, el('strong', { textContent: `${turn.undone ? 'Undone: ' : 'Changed '}${files.length === 1 ? '1 file' : `${files.length} files`}` }), ...(added ? [el('span', { className: 'plus', textContent: `+${added}` })] : []), ...(removed ? [el('span', { className: 'minus', textContent: `−${removed}` })] : []),
      el('button', { type: 'button', textContent: 'View changes', title: 'Open the uncommitted changes', onclick: () => openChanges(s) }), el('span', { className: 'space' }), ...(turn.to ? [back] : [])), rows);
    node.classList.toggle('undone', Boolean(turn.undone));
    return node;
  }

  /** The buttons below the last answer of a turn. */
  function foot(s, answer, at, step) {
    const act = (name, title, run) => { const b = el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title }, icon(name)); b.onclick = () => run(b); return b; };
    const time = timed(el('small'), Number(answer.dataset.at) || at);
    return el('div', { className: 'foot' },
      act('copy', 'Copy this answer', (b) => clipboard().writeText(answer.raw?.text ?? answer.innerText).then(() => { b.replaceChildren(icon('check')); setTimeout(() => b.replaceChildren(icon('copy')), 1200); })),
      ...(s.link ? [] : [act('fork', 'Fork: continue from here in a new session', () => fork(s, step()))]),
      act('pin', 'Pin as chapter', () => pins.toggle(s, answer)),
      ...(speak.able() ? [act('sound', 'Read aloud', (b) => speak.toggle(answer.innerText, (on) => { b.ariaPressed = String(on); }))] : []),
      act('chat', 'Ask about this in the side chat', () => aside(s, answer)), time);
  }

  setInterval(() => { for (const x of document.querySelectorAll('.foot small[data-at], .actions time[data-at]')) x.textContent = stamp(Number(x.dataset.at), Date.now()); }, 30_000);
  return { card, foot };
}

/** Windows' own voices. The button only exists when the language is really available, so nothing is read with a foreign accent. */
export function reader(language) {
  let done = null;
  const voice = () => speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(language().slice(0, 2).toLowerCase()));
  // The list of voices is only filled after it was asked for once.
  speechSynthesis.getVoices();
  return {
    able: () => Boolean(voice()),
    toggle(text, change) {
      const mine = done;
      speechSynthesis.cancel();
      done?.(false);
      done = null;
      if (mine === change || mine?.key === text) return;
      const words = Object.assign(new SpeechSynthesisUtterance(text), { voice: voice(), lang: voice().lang }), end = Object.assign((on) => change(on), { key: text });
      words.onend = words.onerror = () => { if (done === end) done = null; change(false); };
      done = end;
      change(true);
      speechSynthesis.speak(words);
    },
  };
}
