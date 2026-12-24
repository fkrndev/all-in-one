// Semua pintasan di satu tempat: dipakai untuk menjalankannya dan untuk menampilkan daftarnya.
import { el } from './render.js';

/** "Ctrl+Shift+D" menurut sebuah penekanan tombol. */
export function comboOf(e) {
  const name = { ' ': 'Space', '+': '+' }[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  // Dengan Shift, tombol simbol berubah tulisannya, jadi dibaca dari letaknya.
  const place = { BracketLeft: '[', BracketRight: ']', Slash: '/', Backslash: '\\', Semicolon: ';', Backquote: '`', Equal: '=', Minus: '-', Comma: ',' }[e.code];
  const key = place && (e.shiftKey || !/^[\x20-\x7e]$/.test(e.key)) ? place : name;
  return [...(e.ctrlKey || e.metaKey ? ['Ctrl'] : []), ...(e.altKey ? ['Alt'] : []), ...(e.shiftKey && (place || e.key.length > 1 || /[a-z]/i.test(e.key)) ? ['Shift'] : []), key].join('+');
}

/** `list`: { keys: ['Ctrl+N'], label, group, run?, anywhere? }. Tanpa `run`, hanya untuk ditampilkan. */
export function shortcuts(list) {
  const byKey = new Map(list.filter((x) => x.run).flatMap((x) => x.keys.map((k) => [k, x])));
  const attach = (doc) => doc.addEventListener('keydown', (e) => {
    const found = byKey.get(comboOf(e));
    // Di dalam terminal, tombol lain milik programnya, termasuk Esc dan Ctrl+D.
    if (!found || (e.target.closest?.('.screens') && !found.anywhere) || (e.repeat && !found.repeats)) return;
    if (doc.querySelector('dialog[open]') && !found.anywhere) return;
    e.preventDefault();
    found.run(e);
  });
  const page = () => {
    const groups = Map.groupBy(list, (x) => x.group);
    return el('div', { className: 'page shortcuts' }, el('h2', { textContent: 'Keyboard shortcuts' }), ...[...groups].flatMap(([title, items]) => [el('h3', { textContent: title }),
      ...items.map((x) => el('div', { className: 'item' }, el('div', { textContent: x.label }), el('span', { className: 'keys' }, ...x.keys.slice(0, 2).flatMap((k, i) => [...(i ? [' or '] : []), ...k.replace(/\+$/, '+Plus').split('+').map((p) => el('kbd', { textContent: { Escape: 'Esc', Plus: '+', ArrowUp: '↑' }[p] ?? p }))]))))]));
  };
  return { attach, page };
}
