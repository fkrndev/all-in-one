// All shortcuts in one place: used both to run them and to list them.
import { el } from './render.js';

/** "Ctrl+Shift+D" for a key press. */
export function comboOf(e) {
  const name = { ' ': 'Space', '+': '+' }[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  // With Shift, symbol keys give another character, so they are read by their position.
  const place = { BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Semicolon: ';', Backquote: '`', Equal: '=', Minus: '-', Comma: ',' }[e.code];
  const key = place && (e.shiftKey || !/^[\x20-\x7e]$/.test(e.key)) ? place : name;
  return [...(e.ctrlKey || e.metaKey ? ['Ctrl'] : []), ...(e.altKey ? ['Alt'] : []), ...(e.shiftKey && (place || e.key.length > 1 || /[a-z]/i.test(e.key)) ? ['Shift'] : []), key].join('+');
}

/** Combinations that cannot be given away: they are needed for typing, or Windows and the web view keep them. */
const KEPT = /^(?:Ctrl\+(?:[CVXZYA]|Enter)|Alt\+F4|(?:Shift\+)?(?:Tab|Enter|Space|Backspace|Delete|Escape|Arrow\w+|Home|End|PageUp|PageDown))$/;
/** Why `combo` cannot be used for `item`, or null. */
export function refused(list, item, combo) {
  if (KEPT.test(combo)) return `${combo} is needed for typing or by Windows.`;
  if (!/^(?:Ctrl|Alt)\+|^F\d+$/.test(combo)) return 'Use Ctrl or Alt together with another key, or a function key.';
  const other = list.find((x) => x !== item && x.keys.includes(combo));
  return other ? `${combo} is already used for “${other.label}”.` : null;
}

/**
 * `list`: { keys: ['Ctrl+N'], label, group, run?, anywhere?, when? }. Without `run` it is only listed, and cannot be changed.
 * The user's own keys are kept with `store`, by label.
 */
export function shortcuts(list, store = { get: () => ({}), set() {} }) {
  const usual = new Map(list.map((x) => [x, x.keys]));
  let byKey = new Map(), waiting = null;
  function read() {
    const own = store.get('own-keys', {});
    for (const x of list) x.keys = x.run && own[x.label] ? [own[x.label]] : usual.get(x);
    // What the user chose wins, also when a later version of the app uses the same keys for something else.
    const order = list.filter((x) => x.run).sort((a, b) => Boolean(own[a.label]) - Boolean(own[b.label]));
    byKey = new Map(order.flatMap((x) => x.keys.map((k) => [k, x])));
  }
  read();
  const attach = (doc) => {
    // Before anything else, so that the new keys do not also do what they did so far.
    doc.addEventListener('keydown', (e) => waiting?.(e), true);
    doc.addEventListener('keydown', act);
    function act(e) {
      if (e.defaultPrevented && waiting) return;
      const found = byKey.get(comboOf(e));
      // Inside the terminal, other keys belong to its program, including Esc and Ctrl+D.
      if (!found || (e.target.closest?.('.screens') && !found.anywhere) || (e.repeat && !found.repeats)) return;
      if (doc.querySelector('dialog[open]') && !found.anywhere) return;
      if (found.when && !found.when(e)) return;
      e.preventDefault();
      found.run(e);
    }
  };
  const keysOf = (x) => x.keys.slice(0, 2).flatMap((k, i) => [...(i ? [' or '] : []), ...k.replace(/\+$/, '+Plus').split('+').map((p) => el('kbd', { textContent: { Escape: 'Esc', Plus: '+', ArrowUp: '↑' }[p] ?? p }))]);
  const page = () => {
    const groups = Map.groupBy(list, (x) => x.group), node = el('div', { className: 'page shortcuts' });
    const row = (x) => {
      const shown = el('span', { className: 'keys' }, ...keysOf(x)), say = el('small', { className: 'bad', role: 'alert' }), out = el('div', { className: 'item' }, el('div', {}, x.label, say), shown);
      if (!x.run) return out;
      const change = el('button', { type: 'button', className: 'change-key', textContent: 'Change', ariaLabel: `Change the keys for ${x.label}` }), own = store.get('own-keys', {})[x.label];
      const stop = () => { waiting = null; change.textContent = 'Change'; shown.replaceChildren(...keysOf(x)); };
      change.onclick = () => {
        if (waiting) return stop();
        shown.replaceChildren('Press the new keys…');
        change.textContent = 'Cancel';
        say.textContent = '';
        waiting = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
          if (e.key === 'Escape') return stop();
          const combo = comboOf(e), why = refused(list, x, combo);
          if (why) { say.textContent = why; return; }
          store.set('own-keys', { ...store.get('own-keys', {}), [x.label]: combo });
          waiting = null;
          read();
          draw();
        };
      };
      change.onblur = () => { if (waiting) stop(); };
      out.append(change);
      if (own) out.append(el('button', { type: 'button', className: 'change-key', textContent: 'Reset', title: `Back to ${usual.get(x)[0]}`, onclick: () => { const { [x.label]: _, ...rest } = store.get('own-keys', {}); store.set('own-keys', rest); read(); draw(); } }));
      return out;
    };
    const draw = () => node.replaceChildren(el('h2', { textContent: 'Keyboard shortcuts' }), ...[...groups].flatMap(([title, items]) => [el('h3', { textContent: title }), ...items.map(row)]));
    draw();
    return node;
  };
  return { attach, page };
}
