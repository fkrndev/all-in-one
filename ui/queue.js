// Messages waiting in line: changed, dragged into another order, sent into the running work, sent instead of it, or removed.
import { el } from './render.js';
import { icon } from './icons.js';
import { carry } from './carry.js';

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
  const writing = node.ownerDocument.activeElement, focused = writing?.closest?.('.mover'), message = focused && node.contains(focused) ? focused.parentNode.message : null;
  node.replaceChildren(...rows);
  if (writing?.matches?.('.requeue') && node.contains(writing)) writing.focus();
  if (message) rows.find((row) => row.message === message)?.querySelector('.mover')?.focus();
}

/** The message with other words. Pictures and files that came with it stay. */
export function reworded(message, text) {
  return { ...message, text, blocks: [...(text ? [{ type: 'text', text }] : []), ...message.blocks.filter((b) => b.type !== 'text')] };
}

const button = (sign, ariaLabel, title, onclick, props = {}) => el('button', { type: 'button', className: 'queue-act', ariaLabel, title, onclick, ...props }, icon(sign));

/** `textOf(message)` is what its row shows; `send` and `replace` get the session and a message that already left the line, or is next. */
export function queueView({ textOf, nameOf, send, replace, refresh, editable = () => true, edited = () => {} }) {
  let held = null;
  /** Messages being changed, with their rows. They are not sent until that is done. */
  const open = new Map();
  const drawn = new WeakMap();
  const place = (s, message, to) => {
    const next = moved(s.queue, message, to);
    if (next.some((x, i) => x !== s.queue[i])) { s.queue = next; refresh(); }
  };

  /** Rows are drawn anew while the agent works, so the drag follows the message and not its row. Escape puts it back. */
  function drag(e, s, message) {
    if (e.button || e.target.closest('button:not(.mover)')) return;
    e.preventDefault();
    const row = e.currentTarget, list = row.parentNode, before = s.queue.indexOf(message);
    row.querySelector('.mover').focus();
    carry(e, {
      row, text: textOf(message),
      begin() { held = message; refresh(); },
      move(m) {
        if (!s.queue.includes(message)) return false;
        const others = [...list.children].filter((x) => x.message !== message);
        place(s, message, others.filter((x) => { const r = x.getBoundingClientRect(); return m.clientY > r.top + r.height / 2; }).length);
      },
      end(cancelled) { held = null; if (cancelled) place(s, message, before); refresh(); },
    });
  }

  function edit(s, message) {
    if (open.has(message) || !s.queue.includes(message)) return;
    const field = el('textarea', { className: 'requeue', value: message.text, rows: 1, ariaLabel: 'Change the queued message' }), row = el('div', { className: 'waiting editing' });
    const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight + 2, 160)}px`; };
    const close = (save) => {
      if (!open.delete(message)) return;
      const text = field.value.trim(), next = save ? reworded(message, text) : message;
      s.queue = s.queue.flatMap((x) => (x !== message ? [x] : next.blocks.length ? [next] : []));
      refresh();
      edited(s);
    };
    field.oninput = grow;
    // Neither may reach the rest of the app: there, Escape stops the agent.
    field.onkeydown = (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); close(true); }
    };
    row.message = message;
    row.append(el('small', { title: 'You are changing this message', ariaLabel: 'Editing' }, icon('edit')), field, button('check', 'Save', 'Save (Enter). It keeps its place in the queue', () => close(true)), button('close', 'Cancel', 'Leave it as it was (Esc)', () => close(false)));
    open.set(message, row);
    refresh();
    requestAnimationFrame(() => requestAnimationFrame(() => { grow(); field.focus(); field.setSelectionRange(field.value.length, field.value.length); }));
  }

  const rows = (s) => (s?.queue ?? []).map((message, at, all) => {
    if (open.has(message)) return open.get(message);
    const sign = [at, all.length, s.busy, message.next, message === held, nameOf(s)].join('|'), known = drawn.get(message);
    if (known?.sign === sign) return known.row;
    const take = () => { s.queue = s.queue.filter((x) => x !== message); };
    const row = el('div', { className: `waiting ${message === held ? 'held' : ''}` });
    row.message = message;
    if (all.length > 1) {
      const grip = el('button', { type: 'button', className: 'mover', title: 'Drag to change the order, or use the arrow keys', ariaLabel: `Move message ${at + 1} of ${all.length}` }, icon('grip'));
      row.onpointerdown = (e) => drag(e, s, message);
      row.classList.add('movable');
      grip.onkeydown = (e) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        place(s, message, at + step);
      };
      row.append(grip);
    }
    row.append(el('small', { title: message.next ? 'Sent next' : 'Waits until the work is done', ariaLabel: message.next ? 'Next' : 'Queued' }, icon(message.next ? 'play' : 'clock')), el('span', { textContent: textOf(message), title: message.text ?? '' }),
      ...(editable(message) && !message.next ? [button('edit', 'Edit', 'Edit this message. It keeps its place', () => edit(s, message))] : []),
      button('send', 'Send now', s.busy ? `Send now: add this to what ${nameOf(s)} is doing` : 'Send this message', () => { take(); send(s, message); }),
      ...(s.busy ? [button('instead', message.next ? 'Stopping…' : 'Stop and send', message.next ? 'Stopping…' : `Stop and send: ends what ${nameOf(s)} is doing, and starts on this message. The other messages keep waiting`, () => replace(s, message), { disabled: Boolean(message.next) })] : []),
      button('close', 'Remove from the queue', 'Remove from the queue', () => { take(); refresh(); }));
    if (editable(message) && !message.next) row.ondblclick = (e) => { if (!e.target.closest('button')) edit(s, message); };
    drawn.set(message, { sign, row });
    return row;
  });
  return Object.assign(rows, { editing: (message) => open.has(message) });
}
