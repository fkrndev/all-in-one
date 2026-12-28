// The bar at the right edge: its icons can be dragged into another order, and the page with Simplenote.
import { el } from './render.js';

/** The known order with what is new put at its own place at the end; what no longer exists is left out. */
export function arranged(all, order) {
  const known = order.filter((id) => all.includes(id));
  return [...known, ...all.filter((id) => !known.includes(id))];
}

/** Lets the buttons of `node` be dragged up and down, or moved with Alt and an arrow key. `get` and `set` keep the order of their ids. */
export function sortable(node, { get, set }) {
  const all = () => [...node.querySelectorAll(':scope > button')], ids = () => all().map((b) => b.id), save = () => set(ids());
  for (const id of arranged(ids(), get())) node.append(document.getElementById(id));
  const seen = () => all().filter((b) => !b.hidden);
  node.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('button');
    if (!b || e.button) return;
    const from = e.clientY, stop = new AbortController(), on = (name, run, more) => addEventListener(name, run, { signal: stop.signal, ...more }), before = ids();
    let moving = false, grip = 0;
    const finish = (cancelled) => {
      stop.abort();
      if (!moving) return;
      b.classList.remove('moving');
      b.style.transform = '';
      if (cancelled) for (const id of before) node.append(document.getElementById(id)); else save();
      // The click that follows letting go must not open anything.
      const block = (c) => { c.stopPropagation(); c.preventDefault(); };
      addEventListener('click', block, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', block, { capture: true }));
    };
    on('pointermove', (m) => {
      if (!moving) {
        if (Math.abs(m.clientY - from) < 5) return;
        moving = true;
        grip = from - b.getBoundingClientRect().top;
        b.classList.add('moving');
      }
      const rest = seen().filter((x) => x !== b), next = rest.find((x) => { const r = x.getBoundingClientRect(); return m.clientY < r.top + r.height / 2; }) ?? null;
      if (b.nextElementSibling !== next && !(next === null && seen().at(-1) === b)) node.insertBefore(b, next);
      b.style.transform = '';
      b.style.transform = `translateY(${Math.round(m.clientY - grip - b.getBoundingClientRect().top)}px)`;
    });
    on('pointerup', () => finish(false));
    on('pointercancel', () => finish(true));
    on('blur', () => finish(true));
    on('keydown', (k) => { if (k.key === 'Escape' && moving) { k.stopPropagation(); k.preventDefault(); finish(true); } }, { capture: true });
  });
  node.addEventListener('keydown', (e) => {
    const b = e.target.closest('button'), step = { ArrowUp: -1, ArrowDown: 1 }[e.key], list = seen(), other = list[list.indexOf(b) + step];
    if (!b || !step || !e.altKey || !other) return;
    e.preventDefault();
    if (step < 0) other.before(b); else other.after(b);
    b.focus();
    save();
  });
}

const FREED = 10 * 60_000;
/**
 * Simplenote's own website. It is a view of its own that lies on top of the page, so it follows the empty place here and gives way to
 * menus and dialogs. `zoom()` is the scale of this window.
 */
export function simplenote({ invoke, guard, zoom, shown, openUrl }) {
  const slot = el('div', { className: 'note-slot' }, el('p', { className: 'note', textContent: 'Loading Simplenote…' }));
  const page = el('div', { className: 'page simplenote' }, el('div', { className: 'note-head' }, el('h2', { textContent: 'Simplenote' }), el('small', { textContent: 'No Simplenote MCP connection' }), el('span', { className: 'space' }), el('button', { type: 'button', textContent: 'Open in browser', onclick: () => openUrl('https://app.simplenote.com/') })), slot);
  let last = null, idle = null, line = Promise.resolve();
  const over = (box) => [...document.querySelectorAll('dialog[open], .menu')].some((x) => { const r = x.getBoundingClientRect(); return r.width && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top; });
  // One after the other, or an old place could win over a newer one.
  const send = (args) => (line = line.then(() => invoke('simplenote', args)).catch((error) => { last = null; guard(() => { throw error; }); }));
  function place() {
    if (!page.isConnected && last === null) return;
    const box = page.isConnected ? slot.getBoundingClientRect() : null, z = zoom(), spot = box && box.width > 40 && box.height > 40 && !over(box) ? { x: box.x * z, y: box.y * z, width: box.width * z, height: box.height * z } : null, key = JSON.stringify(spot);
    if (key === last) return;
    const never = last === null;
    last = key;
    clearTimeout(idle);
    if (!page.isConnected) idle = setTimeout(() => { last = null; send({ spot: null, close: true }); }, FREED);
    if (spot || !never) send({ spot, close: false });
  }
  const later = () => requestAnimationFrame(place);
  new ResizeObserver(later).observe(slot);
  addEventListener('resize', later);
  document.addEventListener('toggle', later, true);
  new MutationObserver(later).observe(document.body, { childList: true });
  return { on: () => page.isConnected, open() { shown(page); later(); }, place: later };
}
