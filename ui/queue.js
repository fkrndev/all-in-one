// Messages waiting in line: dragged into another order, sent into the running work, sent instead of it, or removed.
import { el } from './render.js';
import { icon } from './icons.js';

/** The list with `item` at position `to`, counted without the item itself. */
export function moved(list, item, to) {
  if (!list.includes(item)) return list;
  const rest = list.filter((x) => x !== item);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, item);
  return rest;
}

/** Puts the rows in `node`. While nothing changed they are left alone, and otherwise the focus stays with its message. */
export function showQueue(node, rows) {
  if (rows.length === node.childNodes.length && rows.every((row, i) => row === node.childNodes[i])) return;
  const focused = node.ownerDocument.activeElement?.closest?.('.mover'), message = focused && node.contains(focused) ? focused.parentNode.message : null;
  node.replaceChildren(...rows);
  if (message) rows.find((row) => row.message === message)?.querySelector('.mover')?.focus();
}

/** `textOf(message)` is what its row shows; `send` and `replace` get the session and a message that already left the line, or is next. */
export function queueView({ textOf, nameOf, send, replace, refresh }) {
  let held = null;
  const drawn = new WeakMap();
  const place = (s, message, to) => {
    const next = moved(s.queue, message, to);
    if (next.some((x, i) => x !== s.queue[i])) { s.queue = next; refresh(); }
  };

  /** Rows are drawn anew while the agent works, so the drag follows the message and not its row. */
  function drag(e, s, message) {
    if (e.button) return;
    e.preventDefault();
    e.currentTarget.focus();
    const list = e.currentTarget.closest('.waiting').parentNode, doc = list.ownerDocument, stop = new AbortController(), on = (target, name, run) => target.addEventListener(name, run, { signal: stop.signal });
    const end = () => { stop.abort(); held = null; refresh(); };
    held = message;
    refresh();
    on(doc, 'pointermove', (m) => {
      if (!s.queue.includes(message)) return end();
      const others = [...list.children].filter((row) => row.message !== message);
      place(s, message, others.filter((row) => { const r = row.getBoundingClientRect(); return m.clientY > r.top + r.height / 2; }).length);
    });
    for (const name of ['pointerup', 'pointercancel']) on(doc, name, end);
    on(doc.defaultView, 'blur', end);
  }

  return (s) => (s?.queue ?? []).map((message, at, all) => {
    const sign = [at, all.length, s.busy, message.next, message === held, nameOf(s)].join('|'), known = drawn.get(message);
    if (known?.sign === sign) return known.row;
    const button = (textContent, title, onclick, props = {}) => el('button', { type: 'button', textContent, title, onclick, ...props }), take = () => { s.queue = s.queue.filter((x) => x !== message); };
    const row = el('div', { className: `waiting ${message === held ? 'held' : ''}` });
    row.message = message;
    if (all.length > 1) {
      const grip = el('button', { type: 'button', className: 'mover', title: 'Drag to change the order, or use the arrow keys', ariaLabel: `Move message ${at + 1} of ${all.length}` }, icon('grip'));
      grip.onpointerdown = (e) => drag(e, s, message);
      grip.onkeydown = (e) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        place(s, message, at + step);
      };
      row.append(grip);
    }
    row.append(el('small', { textContent: message.next ? 'Next' : 'Queued' }), el('span', { textContent: textOf(message), title: message.text ?? '' }),
      button('Send now', s.busy ? `Add this to what ${nameOf(s)} is doing now` : 'Send this message', () => { take(); send(s, message); }),
      ...(s.busy ? [button(message.next ? 'Stopping…' : 'Stop and send', `Stop what ${nameOf(s)} is doing now, and start on this message. The other messages keep waiting`, () => replace(s, message), { disabled: Boolean(message.next) })] : []),
      button('×', 'Remove from the queue', () => { take(); refresh(); }, { ariaLabel: 'Remove from the queue' }));
    drawn.set(message, { sign, row });
    return row;
  });
}
