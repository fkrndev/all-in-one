// Small menus and dialogs used everywhere.
import { el } from './render.js';
import { icon } from './icons.js';
import { rank } from './match.js';

/** The document the user is working in: the main window, or a detached panel. Dialogs appear there. */
export const stage = { doc: globalThis.document };
/** The clipboard only accepts the window that is active. */
export const clipboard = () => stage.doc.defaultView.navigator.clipboard;

/** Holds the place of `anchor`: a menu disappears together with what it is attached to, and a button may hide or be drawn anew while its menu is open. */
function standIn(anchor) {
  const r = anchor.getBoundingClientRect(), point = el('span', { className: 'point' });
  Object.assign(point.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  anchor.ownerDocument.body.append(point);
  return point;
}

/**
 * items: { label, detail?, hint?, badges?, note?, icon?, checked?, danger?, key?, run }, or { label, note?, sub } for a submenu,
 * or '-' for a line. `key` is a digit that works while the menu is open.
 */
export function menu(anchor, items, parent = null) {
  const list = el('div', { className: 'menu-list' }), box = el('div', { className: parent ? 'menu side' : 'menu', popover: 'auto' });
  const root = parent ?? box;
  let child = null;
  const open = (b, x) => { if (!child?.isConnected || child.owner !== b) { child = menu(b, x.sub(), root); child.owner = b; } };
  const draw = (shown) => list.replaceChildren(...shown.map((x) => {
    if (x === '-') return el('hr');
    const b = el('button', { type: 'button', className: x.danger ? 'danger' : '', title: x.hint ?? '' });
    b.onclick = () => { if (x.sub) return open(b, x); root.hidePopover(); x.run(); };
    if (x.sub) { b.ariaHasPopup = 'menu'; b.onkeydown = (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); open(b, x); } }; }
    if (x.key) b.dataset.key = x.key;
    if (x.icon) b.append(icon(x.icon));
    b.append(el('span', { className: 'label' }, x.label, ...(x.detail ? [el('small', { textContent: x.detail })] : [])), ...(x.badges ?? []).map((text) => el('small', { className: `badge ${text === 'Free' ? 'free' : ''}` }, ...(text === 'Free' ? [] : [icon('info')]), text)), el('span', { className: 'space' }));
    if (x.note) b.append(el('small', { className: x.note === 'Free' ? 'free' : '', textContent: x.note }));
    b.append(...(x.sub ? [icon('right')] : x.checked ? [icon('check')] : x.key ? [el('small', { className: 'key', textContent: x.key })] : []));
    return b;
  }));
  // One row at a time is lit: the one under the pointer, or the one the arrow keys lead to. While searching, the field keeps the focus.
  list.onpointermove = (e) => { const b = e.target.closest('button'); if (b && b !== b.ownerDocument.activeElement && b.ownerDocument.activeElement?.tagName !== 'INPUT') b.focus({ preventScroll: true }); };
  const move = (step) => {
    const all = [...list.querySelectorAll('button')], now = all.indexOf(box.ownerDocument.activeElement);
    all[(now + step + all.length) % all.length]?.focus();
  };
  if (items.length > 12) {
    const field = el('input', { type: 'search', placeholder: 'Search', ariaLabel: 'Search' });
    field.oninput = () => draw(rank(items.filter((x) => x !== '-'), field.value.trim(), (x) => (x.note ? `${x.label} ${x.note}` : x.label), 200));
    field.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); } };
    box.append(field);
  }
  box.append(list);
  box.onkeydown = (e) => {
    if (e.key === 'Escape') e.stopPropagation();
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    if (e.key === 'ArrowLeft' && parent && e.target.tagName !== 'INPUT') { e.preventDefault(); box.hidePopover(); anchor.focus(); }
    if (/^[1-9]$/.test(e.key) && e.target.tagName !== 'INPUT') list.querySelector(`[data-key="${e.key}"]`)?.click();
  };
  // A submenu needs its own button, or its parent would close.
  const point = parent ? null : standIn(anchor);
  box.ontoggle = (e) => { if (e.newState === 'closed') { box.remove(); point?.remove(); } };
  draw(items);
  anchor.ownerDocument.body.append(box);
  box.showPopover({ source: point ?? anchor });
  (box.querySelector('input') ?? list.querySelector('.icon-check')?.parentNode ?? list.querySelector('button'))?.focus();
  list.querySelector('.icon-check')?.scrollIntoView({ block: 'nearest' });
  return box;
}

/** A menu at a point of the page, such as where the user right-clicked. */
export function menuAt(doc, x, y, items) {
  const anchor = el('span', { className: 'point' });
  Object.assign(anchor.style, { left: `${x}px`, top: `${y}px` });
  doc.body.append(anchor);
  menu(anchor, items).addEventListener('toggle', (t) => { if (t.newState === 'closed') anchor.remove(); });
}

export function dialog(build) {
  return new Promise((resolve) => {
    const form = el('form', { method: 'dialog' }), box = el('dialog', { className: 'dialog' }, form);
    build(form, (value) => { resolve(value); box.close(); });
    box.onclose = () => { resolve(null); box.remove(); };
    box.onkeydown = (e) => { if (e.key === 'Escape') e.stopPropagation(); };
    // A click outside counts as Cancel. It has to start there, so selecting text and letting go outside closes nothing.
    box.onpointerdown = (e) => {
      const r = box.getBoundingClientRect();
      if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close();
    };
    stage.doc.body.append(box);
    box.showModal();
  });
}

const buttons = (label, danger, done) => el('div', { className: 'buttons' },
  el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(null) }),
  el('button', { type: 'submit', textContent: label, className: danger ? 'danger-fill' : 'primary' }));

export const askText = (title, value) => dialog((form, done) => {
  const field = el('input', { value, ariaLabel: title, autofocus: true });
  form.onsubmit = (e) => { e.preventDefault(); done(field.value.trim() || null); };
  form.append(el('strong', { textContent: title }), field, buttons('Save', false, done));
  setTimeout(() => field.select());
});

export const confirmAction = (title, text, label, danger = true) => dialog((form, done) => {
  form.onsubmit = (e) => { e.preventDefault(); done(true); };
  form.append(el('strong', { textContent: title }), ...[text].flat().map((x) => (typeof x === 'string' ? el('p', { textContent: x }) : x)), buttons(label, danger, done));
});

/** A dialog with fields of its own; the result is only yes or no. */
export const form = (title, nodes, label) => dialog((box, done) => {
  box.onsubmit = (e) => { e.preventDefault(); done(true); };
  box.append(el('strong', { textContent: title }), ...nodes, buttons(label, false, done));
  setTimeout(() => box.querySelector('textarea, input:not([type=checkbox])')?.focus());
});

