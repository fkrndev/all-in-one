// Small menus and dialogs used everywhere.
import { el } from './render.js';
import { icon } from './icons.js';
import { rank } from './match.js';

/** The document the user is working in: the main window, or a detached panel. Dialogs appear there. */
export const stage = { doc: globalThis.document };
/** The clipboard only accepts the window that is active. */
export const clipboard = () => stage.doc.defaultView.navigator.clipboard;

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
  box.ontoggle = (e) => { if (e.newState === 'closed') box.remove(); };
  draw(items);
  anchor.ownerDocument.body.append(box);
  box.showPopover({ source: anchor });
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

function dialog(build) {
  return new Promise((resolve) => {
    const form = el('form', { method: 'dialog' }), box = el('dialog', { className: 'dialog' }, form);
    build(form, (value) => { resolve(value); box.close(); });
    box.onclose = () => { resolve(null); box.remove(); };
    box.onkeydown = (e) => { if (e.key === 'Escape') e.stopPropagation(); };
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

/** Searching all sessions. rows: { label, hint, run } */
export const searchDialog = (rows) => dialog((form, done) => {
  const field = el('input', { type: 'search', placeholder: 'Search sessions', ariaLabel: 'Search sessions', autofocus: true });
  const list = el('div', { className: 'menu-list' });
  const draw = () => {
    const found = rank(rows, field.value.trim(), (r) => r.label, 50);
    list.replaceChildren(...found.map((r) => el('button', { type: 'button', onclick: () => { done(null); r.run(); } }, el('span', { textContent: r.label }), el('small', { textContent: r.hint }))));
    if (!found.length) list.append(el('p', { className: 'note', textContent: 'No sessions found.' }));
  };
  field.oninput = draw;
  form.onsubmit = (e) => { e.preventDefault(); list.querySelector('button')?.click(); };
  form.className = 'search';
  form.append(field, list);
  draw();
});
