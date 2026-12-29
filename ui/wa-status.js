// WhatsApp status updates: who posted what in the last 24 hours, and the window that plays them one after the other.
import { el } from './render.js';
import { icon } from './icons.js';
import { stage } from './ui.js';

/** The updates of each person, the latest person first. `mine` are the user's own. */
export function byPerson(rows) {
  const all = new Map(), mine = [];
  for (const x of rows) {
    if (x.me) { mine.push(x); continue; }
    if (!all.has(x.sender)) all.set(x.sender, { who: x.sender, name: x.name, items: [] });
    all.get(x.sender).items.push(x);
  }
  const people = [...all.values()].map((p) => ({ ...p, at: p.items.at(-1).at, fresh: p.items.some((x) => !x.seen) })).sort((a, b) => b.at - a.at);
  return { mine, fresh: people.filter((p) => p.fresh), seen: people.filter((p) => !p.fresh) };
}
/** "Today at 06:00", as WhatsApp says it. */
export function since(at, now = Date.now()) {
  const d = new Date(at * 1000), two = (n) => String(n).padStart(2, '0');
  return `${d.toDateString() === new Date(now).toDateString() ? 'Today' : 'Yesterday'} at ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** A ring with one piece for each update; those already seen are gray. */
export function ring(items) {
  const make = (name, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', name); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const svg = make('svg', { viewBox: '0 0 48 48', class: 'wa-ring', 'aria-hidden': 'true' }), round = 2 * Math.PI * 22.5, part = round / items.length, gap = items.length > 1 ? Math.min(5, part * 0.4) : 0;
  items.forEach((x, i) => svg.append(make('circle', { cx: 24, cy: 24, r: 22.5, class: x.seen ? 'seen' : '', 'stroke-dasharray': `${part - gap} ${round - part + gap}`, 'stroke-dashoffset': `${-(i * part + gap / 2)}`, transform: 'rotate(-90 24 24)' })));
  return svg;
}
/** How long a picture or text stays, in ms. */
export const stay = (x) => (x.kind === 'text' ? Math.min(12_000, 4000 + (x.text?.length ?? 0) * 45) : 5500);
/** 0xAARRGGBB, as WhatsApp keeps it. */
export const colorOf = (argb) => `#${((argb ?? 0xff1e6e4f) & 0xffffff).toString(16).padStart(6, '0')}`;

/**
 * Plays the updates of `people`, from the first unseen one of `at`. `load(item)` gives the bytes, `glance(item)` what is known before,
 * `seen(item)` is told about each one shown, `reply(person, item, text)` answers its author, `photo(person)` shows the profile photo.
 */
export function story(people, at, { load, glance, seen, face, reply, photo, remove }) {
  const bars = el('div', { className: 'story-bars' }), who = el('div', { className: 'story-who' }), room = el('div', { className: 'story-room' }), words = el('p', { className: 'story-words' });
  const round = (className, title, shape, run) => el('button', { type: 'button', className, title, ariaLabel: title, onclick: (e) => { e.stopPropagation(); run(); } }, icon(shape));
  const answer = el('input', { type: 'text', placeholder: 'Reply…', ariaLabel: 'Reply to this status', autocomplete: 'off' }), told = el('small', { role: 'status' });
  const form = el('form', { className: 'story-reply' }, answer, el('button', { type: 'submit', title: 'Send', ariaLabel: 'Send' }, icon('send')));
  const card = el('div', { className: 'story-card' }, bars, who, room, words, told, form);
  const box = el('dialog', { className: 'viewer wa-story', ariaLabel: 'Status' }, card, round('viewer-close', 'Close (Esc)', 'close', () => box.close()), round('viewer-turn before', 'Previous', 'left', () => step(-1)), round('viewer-turn after', 'Next', 'right', () => step(1)));
  const start = (p) => Math.max(0, p.items.findIndex((x) => !x.seen));
  let n = start(people[at]), turn = 0, address = '', film = null, spent = 0, length = 0, last = 0, held = false, frame = 0;

  function clear() { film?.pause(); film = null; room.replaceChildren(); if (address) URL.revokeObjectURL(address); address = ''; }
  function step(by) {
    n += by;
    if (n >= people[at].items.length) { if (at + 1 >= people.length) return box.close(); at++; n = start(people[at]); }
    if (n < 0) { if (at) { at--; n = people[at].items.length - 1; } else n = 0; }
    show();
  }
  const waits = () => held || !document.hasFocus() || box.contains(document.activeElement) && document.activeElement === answer;
  function tick(now) {
    frame = requestAnimationFrame(tick);
    const passed = now - last;
    last = now;
    if (film) { if (waits()) film.pause(); else if (film.paused && !film.ended) film.play().catch(() => {}); if (film.duration) { spent = film.currentTime; length = film.duration; } } else if (length && !waits()) spent += passed;
    bars.children[n]?.firstChild.style.setProperty('width', `${length ? Math.min(100, (spent / length) * 100) : 0}%`);
    if (length && !film && spent >= length) step(1);
  }
  async function show() {
    const mine = ++turn, person = people[at], item = person.items[n], current = () => mine === turn;
    clear();
    spent = length = 0; held = false; told.textContent = '';
    bars.replaceChildren(...person.items.map((_, i) => el('i', {}, el('b', { style: `width: ${i < n ? 100 : 0}%` }))));
    const portrait = el('button', { type: 'button', title: 'View profile photo', ariaLabel: 'View profile photo', onclick: () => { held = true; photo(person); } }, face(person));
    who.replaceChildren(portrait, el('div', {}, el('strong', { textContent: person.name }), el('small', { textContent: since(item.at) })), ...(item.me ? [round('story-delete', 'Delete this status', 'trash', () => { held = true; remove(item, () => box.close(), () => { held = false; }); })] : []));
    form.hidden = Boolean(item.me);
    words.textContent = item.kind === 'text' ? '' : item.text;
    room.style.background = '';
    if (!item.seen) { item.seen = true; seen(item); }
    try {
      const about = await glance(item);
      if (!current()) return;
      if (item.kind === 'text') { room.style.background = colorOf(about.back); room.replaceChildren(el('p', { className: 'story-text', textContent: item.text })); length = stay(item); return; }
      room.replaceChildren(...(about.small ? [el('img', { className: 'viewer-small', src: `data:image/jpeg;base64,${about.small}`, alt: '' })] : []), el('p', { className: 'viewer-wait', textContent: 'Loading…' }));
      if (!['image', 'video', 'voice', 'audio'].includes(item.kind)) throw 'This kind of status can only be seen on your phone.';
      const bytes = await load(item);
      if (!current()) return;
      const moving = item.kind !== 'image';
      address = URL.createObjectURL(new Blob([bytes], { type: item.kind === 'video' ? 'video/mp4' : moving ? 'audio/ogg' : 'image/jpeg' }));
      if (!moving) { room.replaceChildren(el('img', { src: address, alt: item.text || 'Status' })); length = stay(item); return; }
      film = el(item.kind === 'video' ? 'video' : 'audio', { src: address, autoplay: true, controls: item.kind !== 'video', onended: () => { if (current()) step(1); }, onerror: () => { if (current()) { film = null; room.replaceChildren(el('p', { className: 'viewer-sorry', textContent: 'This video cannot be played here.' })); length = 4000; } } });
      room.replaceChildren(film);
    } catch (e) { if (current()) { room.replaceChildren(el('p', { className: 'viewer-sorry', textContent: String(e?.message ?? e) })); length = 4000; } }
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const text = answer.value.trim(), person = people[at], item = person.items[n];
    if (!text) return;
    answer.value = ''; answer.blur();
    try { await reply(person, item, text); told.textContent = 'Sent'; } catch (error) { answer.value = text; told.textContent = String(error?.message ?? error); }
  };
  // Held down, it waits; a click moves on, on the left side back.
  let down = 0;
  room.onpointerdown = () => { held = true; down = Date.now(); };
  room.onpointerup = (e) => { held = false; if (e.target.closest('audio')) return; if (Date.now() - down < 250) { const r = room.getBoundingClientRect(); step(e.clientX < r.left + r.width / 3 ? -1 : 1); } };
  room.onpointerleave = () => { held = false; };
  box.onclick = (e) => { held = false; if (e.target === box) box.close(); };
  box.onkeydown = (e) => {
    if (e.key === 'Escape') return e.stopPropagation();
    if (e.target === answer) return;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) { e.preventDefault(); step(by); } else if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); held = !held; }
  };
  box.onclose = () => { turn++; cancelAnimationFrame(frame); clear(); box.remove(); };
  stage.doc.body.append(box);
  box.showModal();
  document.activeElement?.blur?.();
  last = performance.now();
  frame = requestAnimationFrame(tick);
  show();
}
