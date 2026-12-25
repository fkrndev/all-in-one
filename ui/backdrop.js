// A picture behind the app. Wherever there is text, enough of the theme's own color lies over it, however strong the user makes the picture.
import { el } from './render.js';
import { SCENES, scene, fitting } from './scenes.js';

/** This much of the theme's color covers the picture behind text. Together with the glow around letters, everything stays readable on any picture. */
export const COVER = 0.84;
const WIDEST = 2560, USUAL = { kind: 'theme', name: '', strength: 35, blur: 0 };

/** The extra cover behind text, when the whole picture is already covered by `dim` (0 to 1). */
export const veil = (dim) => (dim >= COVER ? 0 : 1 - (1 - COVER) / (1 - dim));

/** The user's own picture stays on this computer, in the storage of the app's window. */
function storage(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('pictures', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('all');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { const db = open.result, deal = db.transaction('all', mode), ask = run(deal.objectStore('all')); deal.oncomplete = () => { db.close(); resolve(ask.result); }; deal.onerror = () => { db.close(); reject(deal.error); }; };
  });
}

/** Any picture the window can read, made no larger than a big screen needs. */
async function reduced(file) {
  const picture = await createImageBitmap(file).catch(() => { throw 'This file cannot be shown as a picture.'; });
  const k = Math.min(1, WIDEST / Math.max(picture.width, picture.height)), canvas = el('canvas', { width: Math.round(picture.width * k), height: Math.round(picture.height * k) });
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL('image/webp', 0.86);
}

export function backdrop({ store, guard }) {
  const wish = matchMedia('(prefers-color-scheme: dark)'), fit = () => fitting(store.get('look', 'blue'), ({ dark: true, light: false })[store.get('theme', 'system')] ?? wish.matches);
  const node = el('div', { id: 'backdrop', ariaHidden: 'true', hidden: true }), now = () => ({ ...USUAL, ...store.get('backdrop', {}) });
  document.body.prepend(node);
  let own = null, turn = 0, redraw = () => {};

  async function show() {
    const mine = ++turn, { kind, name, strength, blur } = now();
    if (kind === 'own') own ??= await storage('readonly', (all) => all.get('backdrop')).catch(() => null);
    if (mine !== turn) return;
    const address = kind === 'own' ? own : kind === 'scene' ? scene(name) : kind === 'theme' ? scene(fit()) : null, dim = 1 - Math.min(50, Math.max(10, strength)) / 100;
    node.hidden = !address;
    document.body.classList.toggle('pictured', Boolean(address));
    if (!address) { node.style.removeProperty('--picture'); return; }
    node.style.setProperty('--picture', `url("${address}")`);
    node.style.setProperty('--blur', `${Math.min(30, Math.max(0, blur))}px`);
    document.body.style.setProperty('--shroud', dim.toFixed(2));
    document.body.style.setProperty('--veil', `${(veil(dim) * 100).toFixed(1)}%`);
  }
  const set = (change) => { store.set('backdrop', { ...now(), ...change }); return show(); };

  /** The choices for the settings page. */
  function page() {
    const box = el('div', { className: 'backs', role: 'radiogroup', ariaLabel: 'Background' }), file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const slider = (label, key, min, max) => { const input = el('input', { type: 'range', min, max, step: 1, value: now()[key], ariaLabel: label }); input.oninput = () => set({ [key]: Number(input.value) }); return el('label', { className: 'back-slider' }, el('span', { textContent: label }), input); };
    const sliders = el('div', { className: 'back-sliders' }, slider('Strength of the picture', 'strength', 10, 50), slider('Blur', 'blur', 0, 30));
    async function draw() {
      const { kind, name } = now(), mine = await storage('readonly', (all) => all.get('backdrop')).catch(() => null);
      const tile = (label, on, address, run) => { const shot = el('div', { className: 'back-shot' }); if (address) shot.style.backgroundImage = `url("${address}")`; else shot.textContent = '—'; return el('button', { type: 'button', className: 'back', role: 'radio', ariaChecked: String(on), onclick: () => guard(async () => { await run(); await draw(); }) }, shot, el('span', { textContent: label })); };
      box.replaceChildren(tile('Matches the colors', kind === 'theme', scene(fit()), () => set({ kind: 'theme' })), tile('None', kind === 'none', null, () => set({ kind: 'none' })), ...SCENES.map((x) => tile(x, kind === 'scene' && name === x, scene(x), () => set({ kind: 'scene', name: x }))), ...(mine ? [tile('Your picture', kind === 'own', mine, () => { own = mine; return set({ kind: 'own' }); })] : []));
      sliders.hidden = kind === 'none';
    }
    file.onchange = () => guard(async () => {
      const chosen = file.files[0];
      file.value = '';
      if (!chosen) return;
      const address = await reduced(chosen);
      await storage('readwrite', (all) => all.put(address, 'backdrop'));
      own = address;
      await set({ kind: 'own' });
      await draw();
    });
    draw();
    redraw = draw;
    return el('div', { className: 'item looks-item' }, el('div', {}, el('strong', { textContent: 'Background' }), el('p', { textContent: 'A picture behind the app. Behind text it is always covered enough to read well.' })), box, sliders, el('button', { type: 'button', className: 'back-own', textContent: 'Choose a picture…', title: 'It stays on this computer', onclick: () => file.click() }), file);
  }
  /** The color theme, or light and dark, may have changed. */
  const follow = () => { if (now().kind === 'theme') show(); redraw(); };
  wish.addEventListener('change', follow);
  show();
  return { page, follow };
}
