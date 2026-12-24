// Menggeser panel kanan ke sisi lain, mengurutkan tabnya, dan melebarkannya.
import { el } from './render.js';

const SPOTS = { left: 'Left', right: 'Right', bottom: 'Bottom' };

/** `tabAt(node)` tab di bawah sebuah simpul, `reorder(tab, before)`, `detach(tab)` saat tabnya dijatuhkan di luar jendela. */
export function docking({ node, middle, terminal, bar, tabAt, reorder, detach }) {
  let spot = localStorage.getItem('side-spot') ?? 'right';
  const grip = el('div', { className: 'side-grip' }), saved = (key) => Number(localStorage.getItem(key)) || 0;
  node.prepend(grip);

  function size(value) {
    const below = spot === 'bottom', whole = below ? middle.parentNode.clientHeight : middle.clientWidth;
    const fit = value ? Math.round(Math.max(below ? 140 : 280, Math.min(value, whole * 0.8))) : 0;
    node.style.width = !below && fit ? `${fit}px` : '';
    node.style.height = below ? `${fit || Math.round(whole * 0.45)}px` : '';
  }
  function place(next = spot) {
    spot = next in SPOTS ? next : 'right';
    localStorage.setItem('side-spot', spot);
    document.body.dataset.side = spot;
    if (spot === 'bottom') terminal.before(node); else if (node.parentNode !== middle) middle.append(node);
    size(saved(spot === 'bottom' ? 'side-height' : 'side-width'));
  }
  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    const below = spot === 'bottom', from = below ? e.clientY : e.clientX, start = below ? node.offsetHeight : node.offsetWidth, way = spot === 'left' ? 1 : -1;
    grip.onpointermove = (m) => size(start + ((below ? m.clientY : m.clientX) - from) * way);
    grip.onpointerup = () => { grip.onpointermove = grip.onpointerup = null; localStorage.setItem(below ? 'side-height' : 'side-width', below ? node.offsetHeight : node.offsetWidth); };
  };
  grip.ondblclick = () => { localStorage.removeItem(spot === 'bottom' ? 'side-height' : 'side-width'); size(0); };

  // ---- Menyeret ----

  bar.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('.x, .tool-button')) return;
    const tab = tabAt(e.target), x = e.clientX, y = e.clientY;
    let zones = null, over = null;
    const inside = (m) => m.clientX >= 0 && m.clientY >= 0 && m.clientX <= innerWidth && m.clientY <= innerHeight;
    const target = (m) => {
      const near = bar.getBoundingClientRect();
      if (tab && m.clientY >= near.top && m.clientY <= near.bottom && m.clientX >= near.left && m.clientX <= near.right) return { tabs: true };
      if (!inside(m)) return tab ? { out: true } : null;
      const area = middle.parentNode.getBoundingClientRect(), a = (m.clientX - area.left) / area.width, b = (m.clientY - area.top) / area.height;
      return { spot: b > 0.7 ? 'bottom' : a < 0.35 ? 'left' : a > 0.65 ? 'right' : null };
    };
    const move = (m) => {
      if (!zones) {
        if (Math.hypot(m.clientX - x, m.clientY - y) < 8) return;
        // Baru ditangkap setelah benar-benar digeser, supaya klik biasa pada tab tetap berlaku.
        bar.setPointerCapture(e.pointerId);
        zones = el('div', { className: 'zones' }, ...Object.entries(SPOTS).map(([id, name]) => el('div', { className: `zone ${id}` }, el('span', { textContent: name }))), el('p', { textContent: tab ? 'Drop outside the window to open this tab on its own' : 'Drop on a side' }));
        middle.parentNode.append(zones);
        document.body.classList.add('dragging');
      }
      over = target(m);
      for (const z of zones.querySelectorAll('.zone')) z.classList.toggle('on', z.classList.contains(over?.spot ?? '-'));
      zones.classList.toggle('out', Boolean(over?.out));
      zones.classList.toggle('quiet', Boolean(over?.tabs));
    };
    const stop = (u) => {
      bar.removeEventListener('pointermove', move);
      for (const k of ['pointerup', 'pointercancel']) bar.removeEventListener(k, stop);
      if (!zones) return;
      zones.remove();
      document.body.classList.remove('dragging');
      if (u.type === 'pointercancel' || !over) return;
      // Klik yang mengikuti geseran tidak boleh memilih tab lain.
      addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true });
      setTimeout(() => dispatchEvent(new MouseEvent('click')), 0);
      if (over.out) detach(tab);
      else if (over.spot) place(over.spot);
      else if (over.tabs) reorder(tab, [...bar.querySelectorAll('.tab')].map((n) => [tabAt(n), n.getBoundingClientRect()]).find(([t, r]) => t !== tab && u.clientX < r.left + r.width / 2)?.[0] ?? null);
    };
    bar.addEventListener('pointermove', move);
    for (const k of ['pointerup', 'pointercancel']) bar.addEventListener(k, stop);
  });
  addEventListener('resize', () => size(saved(spot === 'bottom' ? 'side-height' : 'side-width')));
  place();
  return { place, get spot() { return spot; }, spots: Object.entries(SPOTS) };
}
