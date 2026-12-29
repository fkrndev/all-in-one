// Slides: an agent designs them as HTML, the user changes words, pictures and places by hand, presents them here, and saves them as PowerPoint.
import { el } from './render.js';
import { icon } from './icons.js';
import { askText, confirmAction, menu } from './ui.js';
import { H, W, aside, clean, css, faults, frame, picture, powerpoint, webPage } from './deck.js';

const INLINE = new Set(['SPAN', 'STRONG', 'EM', 'B', 'I', 'U', 'A', 'BR', 'SMALL', 'CODE', 'MARK', 'SUB', 'SUP']);
const PLAIN = '.slide{padding:80px 96px;display:flex;flex-direction:column;justify-content:center;gap:28px;background:#fff;color:#1a2233}.slide h1{font-size:76px;line-height:1.1}.slide h2{font-size:52px;line-height:1.15}.slide p,.slide li{font-size:32px}';
const BLANK = () => ({ id: crypto.randomUUID(), html: '<h2>New slide</h2><p>Double-click to write here</p>', notes: '' });
/** A picture no larger than a slide can show. */
async function shrink(address) {
  const img = new Image();
  img.src = address;
  await img.decode();
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  if (address.length < 700_000 || /^data:image\/(gif|svg)/.test(address)) return address;
  const c = el('canvas', { width: Math.max(1, Math.round(img.naturalWidth * scale)), height: Math.max(1, Math.round(img.naturalHeight * scale)) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.88);
}
const fileName = (title, end) => `${title.replace(/[\\/:*?"<>|\n]/g, ' ').trim().slice(0, 80) || 'slides'}.${end}`;
const base64 = (text) => { let out = ''; const all = new TextEncoder().encode(text); for (let i = 0; i < all.length; i += 0x8000) out += String.fromCharCode(...all.subarray(i, i + 0x8000)); return btoa(out); };

/** `shown(node)` puts the page on the screen, `full(on)` fills the screen, `ask(text)` begins a message, `pickFiles()` asks for files. */
export function slideshow({ invoke, guard, shown, full, ask, pickFiles }) {
  const head = el('div', { className: 'mind-head' }), rail = el('div', { className: 'deck-rail', role: 'list' }), bar = el('div', { className: 'deck-bar' }), room = el('div', { className: 'deck-room' }), mark = el('div', { className: 'deck-mark', hidden: true }, el('i')), notes = el('textarea', { className: 'deck-notes', rows: 2, placeholder: 'What you want to say on this slide. Only you see it.', ariaLabel: 'Notes for the speaker' });
  const main = el('div', { className: 'deck-main' }, bar, room, notes), body = el('div', { className: 'deck-body' }, rail, main), page = el('div', { className: 'page mindmap slides' }, head, body), name = el('span');
  let all = [], open = null, at = 0, doc = null, chosen = null, writing = null, saving = null, undo = [], redo = [], last = '', scale = 1;
  const latest = () => all.sort((a, b) => b.at - a.at), slide = () => open?.slides[at];
  const load = async () => { all = await invoke('mindmaps', { slides: true }); latest(); };
  const write = (deck) => invoke('mindmap_save', { id: deck.id, map: deck, slides: true });
  const copyOf = () => JSON.stringify({ title: open.title, style: open.style, slides: open.slides });

  // ---- Keeping ----

  /** Reads the slide back from the screen. */
  function take() {
    if (!doc || !open || !slide()) return;
    const root = doc.querySelector('.slide').cloneNode(true);
    root.querySelectorAll('[contenteditable]').forEach((x) => x.removeAttribute('contenteditable'));
    slide().html = root.innerHTML;
  }
  function changed(thumb = true) {
    take();
    const now = copyOf();
    if (now === last) return;
    undo.push(last); if (undo.length > 60) undo.shift();
    redo = []; last = now; open.at = Date.now();
    clearTimeout(saving); saving = setTimeout(flush, 700);
    if (thumb) drawThumb(at);
    drawHead();
  }
  async function flush() { clearTimeout(saving); if (!saving) return; saving = null; const deck = open; if (deck) await guard(() => write(deck)); }
  function step(from, to) {
    if (!from.length) return;
    to.push(last); last = from.pop();
    Object.assign(open, JSON.parse(last), { at: Date.now() });
    at = Math.min(at, open.slides.length - 1);
    clearTimeout(saving); saving = setTimeout(flush, 700);
    draw();
  }

  // ---- The bars ----

  const button = (text, shape, run, title = '', className = '') => el('button', { type: 'button', className, title, onclick: run }, ...(shape ? [icon(shape)] : []), ...(text ? [text] : []));
  const small = (shape, title, run, off = false) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, disabled: off, onclick: run }, icon(shape));
  function drawHead() {
    const pick = el('button', { type: 'button', className: 'mind-pick', title: 'Your slides', onclick: () => menu(pick, latest().map((x) => ({ label: x.title || 'Untitled', checked: x === open, run: () => show(x) }))) }, name, icon('down'));
    const send = button('Save as', 'save', () => menu(send, [{ label: 'PowerPoint (.pptx)', detail: 'Texts can still be edited there', run: () => guard(() => out('pptx')) }, { label: 'PDF…', detail: 'Choose “Save as PDF” as the printer', run: () => guard(print) }, { label: 'This slide as a picture', run: () => guard(() => out('png')) }, { label: 'Web page (.html)', run: () => guard(() => out('html')) }]));
    const more = small('more', 'More', () => menu(more, [{ label: 'Rename…', icon: 'pencil', run: () => guard(async () => { const title = await askText('Name', open.title); if (title?.trim()) { open.title = title.trim(); changed(false); } }) }, { label: 'Duplicate', icon: 'copy', run: () => guard(async () => { take(); show(await make({ ...structuredClone(open), title: `${open.title} (copy)` })); }) }, '-', { label: 'Delete these slides', danger: true, run: () => guard(remove) }]));
    name.textContent = open?.title ?? '';
    head.replaceChildren(el('h2', { textContent: 'Slides' }), ...(open ? [pick] : []), button('New', 'plus', () => guard(fresh)), ...(open ? [el('span', { className: 'space' }), Object.assign(button('Undo', null, () => step(undo, redo), 'Undo (Ctrl+Z), redo with Ctrl+Y'), { disabled: !undo.length }), button('Ask an agent', 'bubble', () => ask(`In my slides “${open.title}”, slide ${at + 1}: `), 'Tell an agent what to change on this slide'), more, send, button('Present', 'play', () => present(), 'Full screen, from this slide on (F5)', 'primary')] : []));
  }
  const view = () => doc.defaultView, text = (x) => x && x.nodeName !== 'IMG' && x.textContent.trim();
  const hue = (label, now, set) => { const i = el('input', { type: 'color', value: now, ariaLabel: label }); i.oninput = () => set(i.value); i.onchange = () => changed(); return el('label', { className: 'deck-hue', title: label }, label, i); };
  const solid = (color) => { const m = /(\d+)[, ]+(\d+)[, ]+(\d+)/.exec(color); return m ? `#${m.slice(1, 4).map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : '#000000'; };
  function drawBar() {
    const x = chosen;
    if (!x) { bar.replaceChildren(button('Text', 'plus', addText), button('Picture', 'plus', () => guard(addPicture)), el('small', { textContent: 'Click something to move or change it. Double-click a text to write.' })); return; }
    const s = view().getComputedStyle(x), size = (by) => { for (const y of [x, ...x.querySelectorAll('*')]) if (y === x || y.style.fontSize || [...y.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) y.dataset.size = parseFloat(view().getComputedStyle(y).fontSize); for (const y of [x, ...x.querySelectorAll('[data-size]')]) if (y.dataset.size) { y.style.fontSize = `${Math.max(8, Math.round(y.dataset.size * by))}px`; delete y.dataset.size; } place(); changed(); };
    bar.replaceChildren(...(text(x) ? [button('A−', null, () => size(1 / 1.12), 'Smaller letters'), button('A+', null, () => size(1.12), 'Larger letters'), button('B', null, () => { x.style.fontWeight = Number(s.fontWeight) >= 600 ? '400' : '700'; changed(); drawBar(); }, 'Bold', 'deck-bold'), hue('Letters', solid(s.color), (v) => { x.style.color = v; })] : []),
      ...(x.nodeName === 'IMG' ? [button('Other picture', null, () => guard(() => swap(x)))] : [hue('Fill', solid(s.backgroundColor), (v) => { x.style.background = v; })]),
      el('span', { className: 'space' }), small('unfold', 'Choose what is around it', () => { if (x.parentElement && !x.parentElement.matches('.slide')) choose(x.parentElement); }, x.parentElement?.matches('.slide')), small('copy', 'Duplicate', () => { const y = x.cloneNode(true); x.after(y); const [a = '0', b = '0'] = (x.style.translate || '').split(' '); y.style.translate = `${parseFloat(a) + 24}px ${parseFloat(b) + 24}px`; choose(y); changed(); }), small('trash', 'Delete (Del)', drop));
  }

  // ---- Changing a slide ----

  function place() {
    if (!chosen?.isConnected || !doc) { mark.hidden = true; return; }
    const r = chosen.getBoundingClientRect(), f = room.querySelector('.deck-frame');
    mark.hidden = false;
    Object.assign(mark.style, { left: `${f.offsetLeft + r.left * scale}px`, top: `${f.offsetTop + r.top * scale}px`, width: `${r.width * scale}px`, height: `${r.height * scale}px` });
  }
  function choose(x) { if (writing && writing !== x) finish(); chosen = x; place(); drawBar(); }
  function finish() { if (!writing) return; const x = writing; writing = null; x.removeAttribute('contenteditable'); mark.classList.remove('writing'); if (!x.textContent.trim() && !x.querySelector('img, svg')) { x.remove(); chosen = null; } changed(); place(); drawBar(); }
  function begin(x) {
    choose(x); writing = x; x.contentEditable = 'plaintext-only'; if (x.contentEditable !== 'plaintext-only') x.contentEditable = 'true';
    mark.classList.add('writing'); x.focus();
    const r = doc.createRange(); r.selectNodeContents(x); const s = doc.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function drop() { if (!chosen) return; chosen.remove(); chosen = null; place(); drawBar(); changed(); }
  function add(x) { doc.querySelector('.slide').append(x); choose(x); changed(); }
  function addText() { const x = doc.createElement('p'); x.textContent = 'New text'; x.setAttribute('style', 'position:absolute;left:96px;top:96px;margin:0;font-size:32px'); add(x); begin(x); }
  async function file() { const path = (await pickFiles())[0]; if (!path) return null; const x = await invoke('read_image', { path }); return shrink(`data:${x.mimeType};base64,${x.data}`); }
  async function addPicture() { const src = await file(); if (!src) return; const x = doc.createElement('img'); x.src = src; x.alt = ''; x.setAttribute('style', 'position:absolute;left:400px;top:160px;width:480px;height:auto'); await x.decode().catch(() => {}); add(x); }
  async function swap(x) { const src = await file(); if (!src) return; const r = x.getBoundingClientRect(); x.src = src; Object.assign(x.style, { width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px`, objectFit: 'cover' }); await x.decode().catch(() => {}); place(); changed(); }
  const moved = (x) => (x.style.translate || '0px 0px').split(' ').map((v) => parseFloat(v) || 0).concat(0).slice(0, 2);

  function wire(d) {
    doc = d; chosen = writing = null;
    const root = doc.querySelector('.slide');
    let grab = null;
    root.addEventListener('pointerdown', (e) => {
      if (writing?.contains(e.target)) return;
      let x = e.target;
      const svg = x.closest?.('svg');
      if (svg) x = svg;
      while (INLINE.has(x.nodeName) && x.parentElement !== root && [...x.parentElement.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) x = x.parentElement;
      e.preventDefault(); doc.defaultView.focus();
      if (x === root) return choose(null);
      // What is chosen already can be dragged by anything within it.
      if (!chosen?.contains(x) || e.detail > 1) choose(x);
      grab = { x: e.clientX, y: e.clientY, from: moved(chosen), on: false };
      root.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove', (e) => { if (!grab || !chosen) return; const dx = e.clientX - grab.x, dy = e.clientY - grab.y; if (!grab.on && Math.hypot(dx, dy) < 5) return; grab.on = true; chosen.style.translate = `${Math.round(grab.from[0] + dx)}px ${Math.round(grab.from[1] + dy)}px`; place(); });
    root.addEventListener('pointerup', () => { const was = grab; grab = null; if (was?.on) changed(); });
    root.addEventListener('dblclick', () => { if (chosen && text(chosen) && !writing) { let x = chosen; while (x.children.length === 1 && x.textContent.trim() === x.children[0].textContent.trim() && !INLINE.has(x.children[0].nodeName)) x = x.children[0]; begin(x); } });
    doc.addEventListener('keydown', keys);
    doc.addEventListener('input', place);
  }
  function keys(e) {
    if (e.key === 'F5') { e.preventDefault(); return present(); }
    if (writing) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); } return; }
    const turn = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) { e.preventDefault(); return key === 'y' || e.shiftKey ? step(redo, undo) : step(undo, redo); }
    if (e.key === 'Escape' && chosen) { e.preventDefault(); e.stopPropagation(); return choose(null); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen) { e.preventDefault(); return drop(); }
    if (e.key === 'Enter' && chosen && text(chosen)) { e.preventDefault(); return begin(chosen); }
    if (turn && chosen) { e.preventDefault(); const [x, y] = moved(chosen), by = e.shiftKey ? 10 : 2; chosen.style.translate = `${x + turn[0] * by}px ${y + turn[1] * by}px`; place(); return changed(); }
    if (turn) { e.preventDefault(); go(at + (turn[0] || turn[1])); }
  }
  let pull = null;
  mark.firstChild.onpointerdown = (e) => { e.preventDefault(); const r = chosen.getBoundingClientRect(); pull = { x: e.clientX, y: e.clientY, w: r.width, h: r.height }; mark.firstChild.setPointerCapture(e.pointerId); };
  mark.firstChild.onpointermove = (e) => {
    if (!pull) return;
    const w = Math.max(20, pull.w + (e.clientX - pull.x) / scale), h = Math.max(12, pull.h + (e.clientY - pull.y) / scale), image = chosen.nodeName === 'IMG' || chosen.nodeName === 'svg';
    Object.assign(chosen.style, { width: `${Math.round(w)}px`, maxWidth: 'none', flex: 'none', height: `${Math.round(image && !e.shiftKey ? (w * pull.h) / pull.w : h)}px` });
    place();
  };
  mark.firstChild.onpointerup = () => { if (pull) { pull = null; changed(); } };
  notes.oninput = () => { slide().notes = notes.value; changed(false); };

  // ---- The slides ----

  function thumb(i) {
    const box = el('span', { className: 'deck-thumb' }, frame(open.slides[i], open.style)), b = el('button', { type: 'button', role: 'listitem', ariaLabel: `Slide ${i + 1}`, ariaCurrent: String(i === at), onclick: () => go(i) }, el('small', { textContent: i + 1 }), box);
    b.oncontextmenu = (e) => { e.preventDefault(); go(i); menu(b, [{ label: 'Duplicate', icon: 'copy', run: () => insert(structuredClone(slide())) }, { label: 'Move up', run: () => shift(-1) }, { label: 'Move down', run: () => shift(1) }, '-', { label: 'Delete', danger: true, run: cut }]); };
    return b;
  }
  function drawThumb(i) { const old = rail.children[i]; if (old) old.querySelector('.deck-frame').srcdoc = frame(open.slides[i], open.style).srcdoc; }
  function insert(x) { finish(); take(); open.slides.splice(at + 1, 0, { ...x, id: crypto.randomUUID() }); doc = null; at++; draw(); changed(false); }
  function shift(by) { const to = at + by; if (to < 0 || to >= open.slides.length) return; finish(); take(); const [x] = open.slides.splice(at, 1); open.slides.splice(to, 0, x); doc = null; at = to; draw(); changed(false); }
  function cut() { if (open.slides.length === 1) return guard(() => { throw 'The last slide stays. Delete all of them under More.'; }); open.slides.splice(at, 1); doc = null; at = Math.min(at, open.slides.length - 1); draw(); changed(false); }
  function go(i) { if (i === at || !open?.slides[i]) return; finish(); take(); [...rail.children].forEach((x, n) => { x.ariaCurrent = String(n === i); }); at = i; drawSlide(); rail.children[i]?.scrollIntoView({ block: 'nearest' }); }
  function drawSlide() {
    doc = null; chosen = null; mark.hidden = true;
    room.replaceChildren(frame(slide(), open.style, wire), mark);
    notes.value = slide().notes ?? '';
    drawBar(); size();
  }
  function size() {
    const f = room.querySelector('.deck-frame');
    if (!f || !room.clientWidth) return;
    scale = Math.min((room.clientWidth - 24) / W, (room.clientHeight - 24) / H);
    f.style.transform = `scale(${scale})`;
    Object.assign(f.style, { left: `${(room.clientWidth - W * scale) / 2}px`, top: `${(room.clientHeight - H * scale) / 2}px` });
    place();
  }
  new ResizeObserver(size).observe(room);
  // Whoever leaves the window may close it next.
  addEventListener('blur', () => { if (saving) { take(); flush(); } });
  function draw() {
    if (!open) {
      body.replaceChildren(el('div', { className: 'mind-none' }, el('p', { textContent: 'No slides yet. Tell an agent what they are about, for whom, and how many. It designs them, and you change them here.' }), el('div', {}, button('Ask an agent', 'bubble', () => ask('Make slides about '), '', 'primary'), button('Empty slides', 'plus', () => guard(fresh)))));
      return drawHead();
    }
    body.replaceChildren(rail, main);
    rail.replaceChildren(...open.slides.map((_, i) => thumb(i)), el('button', { type: 'button', className: 'deck-add', title: 'Add a slide after this one', onclick: () => insert(BLANK()) }, icon('plus')));
    drawHead(); drawSlide();
  }
  function show(deck, where = 0) { finish(); take(); flush(); open = deck; at = Math.min(where, (deck?.slides.length ?? 1) - 1); doc = null; undo = []; redo = []; last = deck ? copyOf() : ''; draw(); }
  async function make(deck) { const made = { ...deck, id: crypto.randomUUID(), at: Date.now() }; await write(made); all.push(made); return made; }
  async function fresh() { const title = await askText('What are the slides about?', ''); if (title?.trim()) { const h = el('h1', { textContent: title.trim() }); show(await make({ title: title.trim(), style: PLAIN, slides: [{ ...BLANK(), html: `${h.outerHTML}<p>Subtitle</p>` }, BLANK()] })); } }
  async function remove() {
    const deck = open;
    if (!await confirmAction('Delete these slides?', `${deck.title}, ${deck.slides.length} slides`, 'Delete')) return;
    clearTimeout(saving); saving = null; doc = null;
    await invoke('mindmap_delete', { id: deck.id, slides: true });
    all = all.filter((x) => x !== deck); open = null;
    show(latest()[0] ?? null);
  }

  // ---- Out of the app ----

  async function made(kind) { finish(); take(); return kind === 'pptx' ? powerpoint(open) : kind === 'png' ? (await picture(slide(), open.style)).split(',')[1] : base64(webPage(open)); }
  async function out(kind) { const data = await made(kind), title = kind === 'png' ? `${open.title} ${at + 1}` : open.title; await invoke('save_copy', { path: fileName(title, kind), data, name: fileName(title, kind) }); }
  function print() {
    finish(); take();
    const f = el('iframe', { className: 'deck-print', title: 'Print' });
    f.setAttribute('sandbox', 'allow-same-origin allow-modals');
    f.srcdoc = webPage(open);
    f.onload = () => { f.contentWindow.onafterprint = () => f.remove(); f.contentWindow.print(); };
    document.querySelector('.deck-print')?.remove();
    document.body.append(f);
  }

  // ---- Presenting ----

  function present() {
    if (!open || document.querySelector('.mind-show')) return;
    finish(); take();
    const list = open.slides, style = open.style, stage = el('div', { className: 'deck-stage' }), count = el('small', { className: 'deck-count' });
    const box = el('dialog', { className: 'mind-show deck-show', ariaLabel: 'Presentation', tabIndex: -1 }, stage, count, el('button', { type: 'button', className: 'show-end', title: 'End (Esc)', ariaLabel: 'End the presentation', onclick: (e) => { e.stopPropagation(); box.close(); } }, icon('close')));
    const frames = new Map();
    let now = at;
    // The next one is drawn ahead, so that it appears at once.
    function need(i) { if (!list[i] || frames.has(i)) return; const f = frame(list[i], style); frames.set(i, f); stage.append(f); }
    function fit() { const k = Math.min(box.clientWidth / W, box.clientHeight / H); stage.style.transform = `translate(-50%, -50%) scale(${k})`; }
    function turn(to) { now = Math.max(0, Math.min(list.length - 1, to)); need(now); need(now + 1); need(now - 1); for (const [i, f] of frames) { f.classList.toggle('on', i === now); if (Math.abs(i - now) > 2) { f.remove(); frames.delete(i); } } count.textContent = `${now + 1} / ${list.length}`; if (!box.contains(document.activeElement)) box.focus({ preventScroll: true }); }
    box.onclick = (e) => turn(now + (e.clientX < box.clientWidth / 4 ? -1 : 1));
    box.onkeydown = (e) => { const by = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, Enter: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[e.key]; e.stopPropagation(); if (by && !e.target.matches('button')) { e.preventDefault(); turn(now + by); } if (e.key === 'Home') turn(0); if (e.key === 'End') turn(list.length - 1); };
    let quiet = null;
    box.onpointermove = () => { box.classList.add('awake'); clearTimeout(quiet); quiet = setTimeout(() => box.classList.remove('awake'), 1800); };
    box.onclose = () => { removeEventListener('resize', fit); clearTimeout(quiet); box.remove(); full(false); go(now); };
    document.body.append(box);
    box.showModal(); full(true); addEventListener('resize', fit); fit(); turn(now); box.focus();
  }
  page.addEventListener('keydown', (e) => { if (e.target.matches('input, textarea')) return; keys(e); if (chosen || e.key.startsWith('Arrow')) e.stopPropagation(); });
  addEventListener('keydown', (e) => { if (e.key === 'F5' && page.isConnected && open) { e.preventDefault(); present(); } });

  // ---- The agents' tool ----

  /** Puts pictures of this computer into the slide itself; those of the web are not loaded. */
  async function embed(html, locate) {
    const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html'), said = [];
    for (const x of d.querySelectorAll('img')) {
      const src = x.getAttribute('src') ?? '';
      if (src.startsWith('data:')) continue;
      x.removeAttribute('src');
      if (/^https?:/i.test(src)) { said.push(`The picture ${src.slice(0, 80)} was left out: save it as a file first and give its path.`); continue; }
      try { const { path, exists } = await locate(src.replace(/^file:\/+/i, '')); if (!exists) throw 0; const y = await invoke('read_image', { path }); x.setAttribute('src', await shrink(`data:${y.mimeType};base64,${y.data}`)); } catch { said.push(`The picture ${src.slice(0, 80)} could not be read. It has to be a PNG, JPEG, GIF or WebP file.`); }
    }
    return { html: d.body.innerHTML, said };
  }
  /** For the agent: pictures are long, and it cannot read them anyway. */
  const brief = (html) => { let n = 0; return html.replace(/src="data:[^"]*"/g, () => `src="kept:${++n}"`); };
  const restore = (html, old) => { const kept = [...(old ?? '').matchAll(/src="(data:[^"]*)"/g)].map((m) => m[1]); return html.replace(/src="kept:(\d+)"/g, (all, n) => (kept[n - 1] ? `src="${kept[n - 1]}"` : 'src=""')); };
  async function ready(x, old, locate, said, n) {
    const { html, said: more } = await embed(restore(String(x.html ?? ''), old?.html), locate), safe = clean(html);
    if (!safe.html) throw `Slide ${n} is empty.`;
    said.push(...more.map((t) => `Slide ${n}: ${t}`));
    return { slide: { id: old?.id ?? crypto.randomUUID(), html: safe.html, notes: String(x.notes ?? old?.notes ?? '') }, styles: safe.styles };
  }
  async function answer(args, locate) {
    if (page.isConnected) { finish(); take(); await flush(); }
    await load();
    // The list is read anew; what is open has to be the same thing.
    if (open) open = all.find((x) => x.id === open.id) ?? null;
    const { action, title } = args, wanted = String(title ?? '').trim(), old = all.find((x) => x.title.toLowerCase() === wanted.toLowerCase());
    if (action === 'list') return { text: all.map((x) => `- ${x.title} (${x.slides.length} slides)`).join('\n') || 'There are none yet.' };
    if (!wanted) throw 'Give the title.';
    if (action !== 'write' && !old) throw 'There are no slides with this title. Use list.';
    const number = (n) => { if (!Number.isInteger(n) || n < 1 || n > old.slides.length) throw `There is no slide ${n}. There are ${old.slides.length}.`; return n - 1; };
    if (action === 'read') { const only = args.slide ? [number(args.slide)] : old.slides.map((_, i) => i); return { text: `<style>\n${old.style}\n</style>\n\n${only.map((i) => `=== Slide ${i + 1}${old.slides[i].notes ? `, notes: ${old.slides[i].notes}` : ''}\n${brief(old.slides[i].html)}`).join('\n\n')}` }; }
    if (action === 'look') { const i = number(args.slide ?? 1); return { text: `Slide ${i + 1} of ${old.slides.length}.`, image: (await picture(old.slides[i], old.style, 'image/jpeg', 1)).split(',')[1] }; }
    const said = [], touched = [];
    let deck = old;
    if (action === 'write') {
      const list = args.slides;
      if (!Array.isArray(list) || !list.length || list.length > 60) throw 'Give 1 to 60 slides, each with its html.';
      if (old && !args.replace) throw 'There are slides with this title, which the user may have changed. Use edit for changes, replace to put new ones in their place, or another title.';
      const all1 = []; for (const [i, x] of list.entries()) all1.push(await ready(typeof x === 'string' ? { html: x } : x, null, locate, said, i + 1));
      const next = { title: wanted, style: css([args.style, ...all1.map((x) => x.styles)].filter(Boolean).join('\n')), slides: all1.map((x) => x.slide) };
      if (old) { Object.assign(old, next, { at: Date.now() }); await write(old); } else deck = await make(next);
      touched.push(...deck.slides.keys());
    } else if (action === 'edit') {
      const next = structuredClone(old);
      if (args.style) { next.style = css(args.style); touched.push(...next.slides.keys()); }
      for (const x of args.changes ?? []) {
        const n = x.slide;
        if (x.do === 'insert') { if (!Number.isInteger(n) || n < 0 || n > next.slides.length) throw `insert puts a slide after the one with that number, 0 to ${next.slides.length}.`; const y = await ready(x, null, locate, said, n + 1); next.slides.splice(n, 0, y.slide); if (y.styles) next.style += `\n${y.styles}`; touched.push(n); continue; }
        if (!next.slides[n - 1]) throw `There is no slide ${n}.`;
        if (x.do === 'delete') { if (next.slides.length === 1) throw 'The last slide cannot be deleted.'; next.slides.splice(n - 1, 1); continue; }
        if (x.html === undefined) { next.slides[n - 1].notes = String(x.notes ?? ''); continue; }
        const y = await ready(x, next.slides[n - 1], locate, said, n); next.slides[n - 1] = y.slide; if (y.styles) next.style += `\n${y.styles}`; touched.push(n - 1);
      }
      Object.assign(old, next, { at: Date.now() }); await write(old);
    } else throw 'The action is write, edit, read, look or list.';
    for (const i of new Set(touched)) if (deck.slides[i]) for (const x of await aside(deck.slides[i], deck.style, faults)) said.push(`Slide ${i + 1}: ${x}.`);
    if (page.isConnected) { const where = open?.id === deck.id ? Math.min(at, deck.slides.length - 1) : 0; doc = null; saving = null; show(deck, where); }
    return { deck, text: `Saved: ${deck.slides.length} slides. The user sees a card that opens them.${said.length ? `\nTo put right with edit:\n${said.map((x) => `- ${x}`).join('\n')}` : ' Nothing is cut off or covered. Use look to see how a slide turned out.'}` };
  }

  return { on: () => page.isConnected, made, answer, async open(id = null) { await flush(); await load(); shown(page); show(all.find((x) => x.id === (id ?? open?.id)) ?? latest()[0] ?? null); size(); } };
}
