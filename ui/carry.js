// Dragging a row in a list: a small card follows the pointer, and an empty place in the list shows where it will land.
import { el } from './render.js';

/**
 * Starts after a few pixels, so a click stays a click. `begin()` empties the row's own place, `move(event)` puts that place where the
 * pointer is and may answer false to stop or a text why it cannot land there, `end(cancelled)` fills it again. The list may be drawn anew meanwhile; the card is not part of it.
 */
export function carry(e, { row, text, begin, move, end }) {
  const doc = row.ownerDocument, stop = new AbortController(), on = (target, name, run, more) => target.addEventListener(name, run, { signal: stop.signal, ...more });
  const box = row.getBoundingClientRect(), from = [e.clientX, e.clientY];
  let card = null;
  const finish = (cancelled) => {
    stop.abort();
    if (!card) return;
    card.remove();
    doc.body.classList.remove('carrying');
    // The click that follows letting go must not press what is below.
    const block = (c) => { c.stopPropagation(); c.preventDefault(); };
    doc.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => doc.removeEventListener('click', block, { capture: true }));
    end(cancelled);
  };
  on(doc, 'pointermove', (m) => {
    if (!card) {
      if (Math.hypot(m.clientX - from[0], m.clientY - from[1]) < 5) return;
      card = el('div', { className: 'carried', ariaHidden: 'true' }, el('span', { textContent: text }));
      card.style.maxWidth = `${Math.min(box.width, 420)}px`;
      doc.body.append(card);
      card.classList.toggle('long', card.firstChild.scrollWidth > card.firstChild.clientWidth);
      doc.body.classList.add('carrying');
      begin();
    }
    // Held where it was taken, but never so far to the left that the pointer leaves a short card.
    const x = m.clientX - Math.min(from[0] - box.left, card.offsetWidth - 16), y = m.clientY - (from[1] - box.top);
    card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    const said = move(m);
    // Where it cannot land, the card says so.
    if (card) card.dataset.no = typeof said === 'string' ? said : '';
    if (said === false) finish(false);
  });
  on(doc, 'pointerup', () => finish(false));
  on(doc, 'pointercancel', () => finish(false));
  on(doc.defaultView, 'blur', () => finish(false));
  on(doc, 'keydown', (k) => { if (k.key === 'Escape' && card) { k.stopPropagation(); k.preventDefault(); finish(true); } }, { capture: true });
}
