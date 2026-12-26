// Pictures in the conversation: small ones next to the step that read or made them, and a large view of any of them.
import { el } from './render.js';
import { icon } from './icons.js';
import { stage } from './ui.js';

const IMAGE = /\.(png|jpe?g|gif|webp)$/i, SMALL = 160;
export const addressOf = (image) => `data:${image.mimeType};base64,${image.data}`;

/** The pictures one step is about: those in its result, or else the file it read or wrote. */
export function picturesOf(t) {
  const inside = (t.content ?? []).map((c) => c.content).filter((c) => c?.type === 'image' && c.data);
  if (inside.length) return inside.map((image) => ({ image, name: '' }));
  if (!['read', 'edit'].includes(t.kind) || t.status !== 'completed') return [];
  const paths = [...(t.locations ?? []).map((x) => x.path), t.rawInput?.file_path, t.rawInput?.path].filter((x) => typeof x === 'string' && IMAGE.test(x));
  return [...new Set(paths)].slice(0, 4).map((path) => ({ path, name: path.split(/[\\/]/).pop() }));
}

/** `list`: { address(), name }. A click beside the picture, Esc and the cross close it; a click on it shows its real size. */
export function view(list, at = 0) {
  const doc = stage.doc, img = el('img', { alt: '' }), name = el('span'), room = el('div', { className: 'viewer-room' }, img), close = el('button', { type: 'button', className: 'viewer-close', title: 'Close (Esc)', ariaLabel: 'Close' }, icon('close'));
  const turn = (by, label, sign) => el('button', { type: 'button', className: `viewer-turn ${by < 0 ? 'before' : 'after'}`, title: label, ariaLabel: label, onclick: (e) => { e.stopPropagation(); go(at + by); } }, icon(sign));
  const box = el('dialog', { className: 'viewer', ariaLabel: 'Picture' }, room, close, ...(list.length > 1 ? [turn(-1, 'Previous', 'left'), turn(1, 'Next', 'right')] : []), el('div', { className: 'viewer-name' }, name));
  let shown = 0;
  async function go(next) {
    at = (next + list.length) % list.length;
    const mine = ++shown, { address, name: label } = list[at];
    box.classList.remove('real');
    name.textContent = [label, list.length > 1 ? `${at + 1} of ${list.length}` : ''].filter(Boolean).join(' · ');
    img.alt = label || 'Picture';
    try {
      const got = await address(), { src, note } = typeof got === 'string' ? { src: got } : got;
      if (mine !== shown) return;
      img.src = src;
      if (note) name.textContent = [name.textContent, note].filter(Boolean).join(' · ');
    } catch (e) { if (mine === shown) { img.removeAttribute('src'); name.textContent = /os error [23]\b/.test(String(e)) ? 'This file no longer exists.' : String(e?.message ?? e); } }
  }
  img.onclick = (e) => { e.stopPropagation(); if (box.classList.contains('real') || img.naturalWidth > img.clientWidth + 1) box.classList.toggle('real'); };
  box.onclick = () => box.close();
  box.onkeydown = (e) => {
    if (e.key === 'Escape') return e.stopPropagation();
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by && list.length > 1) { e.preventDefault(); go(at + by); }
  };
  box.onclose = () => { shown++; box.remove(); };
  doc.body.append(box);
  box.showModal();
  go(at);
}

/** Pictures as they were when they appeared, because agents delete and overwrite screenshots. Kept outside the page's memory, the latest first. */
const kept = [], ROOM = 80_000_000;
function keep(owner, address) {
  const [head, data] = address.split(',');
  owner.blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: head.slice(5, head.indexOf(';')) });
  kept.unshift(owner);
  for (let sum = 0, i = 0; i < kept.length; i++) if ((sum += kept[i].blob.size) > ROOM && i) { for (const old of kept.splice(i)) old.blob = null; }
}
const written = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });

/** A small copy, so that a long conversation does not hold many large pictures. */
async function shrink(address) {
  const picture = new Image();
  picture.src = address;
  await picture.decode();
  const k = Math.min(1, SMALL / Math.max(picture.naturalWidth, picture.naturalHeight)), canvas = el('canvas', { width: Math.max(1, Math.round(picture.naturalWidth * k)), height: Math.max(1, Math.round(picture.naturalHeight * k)) });
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.85);
}

/**
 * The small pictures of steps. `load(path)` reads a picture file. Files are only read once their row is in view, and one that is gone by now
 * simply has no picture.
 */
export function thumbnails(load) {
  const due = new WeakMap(), seen = new IntersectionObserver((entries) => { for (const { isIntersecting, target } of entries) if (isIntersecting) { seen.unobserve(target); const list = due.get(target) ?? []; due.delete(target); for (const b of list) b.wake(); } }, { rootMargin: '300px' });
  /** Loads the picture once `anchor` is in view. Looking again makes the observer report one that already is. */
  function wait(anchor, b) { due.set(anchor, [...(due.get(anchor) ?? []), b]); seen.unobserve(anchor); seen.observe(anchor); }
  function one({ image, path, name }, all) {
    const mine = { blob: null }, first = async () => addressOf(image ?? await load(path)), img = el('img', { alt: name || 'Picture' }), b = el('button', { type: 'button', className: 'thumb', title: name ? `Show ${name}` : 'Show the picture', ariaLabel: name ? `Show ${name}` : 'Show the picture', hidden: true }, img);
    const address = async () => {
      if (mine.blob) return written(mine.blob);
      try { return await first(); } catch (e) { if (!img.src) throw e; return { src: img.src, note: 'only this small copy is left, because the file is gone' }; }
    };
    b.picture = { address, name };
    // The row itself opens and closes; the picture must not do that as well.
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const list = all().filter((x) => !x.hidden); view(list.map((x) => x.picture), list.indexOf(b)); };
    b.wake = async () => { try { const whole = await first(); img.src = await shrink(whole); if (path) keep(mine, whole); b.hidden = false; b.onready?.(); } catch { b.remove(); } };
    return b;
  }
  /** Fills `node` with the pictures of a step; nothing is loaded again while they stay the same. `anchor` is what the user sees of it: steps are inside a row that is usually closed. */
  return function show(node, list, changed, anchor) {
    const key = list.map((x) => x.path ?? `${x.image.data.length} ${x.image.data.slice(-40)}`).join('|');
    if (node.key === key) return;
    node.key = key;
    const made = list.map((x) => one(x, () => [...node.querySelectorAll('.thumb')]));
    node.replaceChildren(...made);
    for (const b of made) { b.onready = changed; wait(anchor, b); }
  };
}
