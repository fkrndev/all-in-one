// Slides as HTML: made safe, drawn in a frame without scripts, checked, and turned into pictures and text boxes.
import { el } from './render.js';

export const W = 1280, H = 720;
const BASE = `*{box-sizing:border-box}.slide{position:relative;width:${W}px;height:${H}px;overflow:hidden;margin:0;background:#fff;color:#1a2233;font:28px/1.4 "Segoe UI",system-ui,sans-serif}.slide h1,.slide h2,.slide h3,.slide p,.slide ul,.slide ol{margin:0}.slide img{max-width:100%}`;

/** Nothing that runs or loads stays: a deck can come from an agent that read a stranger's page, and is saved as a web page, too. */
export function clean(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form, noscript, template, foreignObject').forEach((x) => x.remove());
  const styles = [...doc.querySelectorAll('style')].map((x) => { x.remove(); return x.textContent; }).join('\n');
  for (const x of doc.querySelectorAll('*')) for (const { name, value } of [...x.attributes]) {
    if (/^on/i.test(name) || name === 'srcset' || (/^(href|xlink:href|src|action|formaction)$/i.test(name) && !/^\s*(#|https?:|mailto:|data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,])/i.test(value))) x.removeAttribute(name);
    else if (name === 'style') x.setAttribute('style', css(value));
  }
  return { html: doc.body.innerHTML.trim(), styles: css(styles) };
}
/** Rules for the whole page mean the slide here. Nothing is loaded from elsewhere. */
export const css = (text) => String(text ?? '').replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!data:|#)[^)]*\)/gi, 'none').replace(/(^|[},>\s])(?::root|html|body)(?=[\s,{.:#[])/g, '$1.slide').replace(/<\/?(style|script)[^>]*>/gi, '');
export const pageOf = (slide, style) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>html,body{margin:0;overflow:hidden;background:transparent}${BASE}${style}</style></head><body><div class="slide">${slide.html}</div></body></html>`;

/** A slide in a frame; `ready(document)` is called once it is drawn. */
export function frame(slide, style, ready = null) {
  const f = el('iframe', { className: 'deck-frame', title: 'Slide', tabIndex: -1 });
  f.setAttribute('sandbox', 'allow-same-origin');
  f.srcdoc = pageOf(slide, style);
  f.onload = () => ready?.(f.contentDocument);
  return f;
}
/** Draws a slide out of sight for as long as `use(document)` needs it. */
export async function aside(slide, style, use) {
  const box = el('div', { className: 'deck-aside', ariaHidden: 'true' });
  try {
    const doc = await new Promise((done) => { box.append(frame(slide, style, done)); document.body.append(box); });
    await Promise.all([...doc.images].map((x) => x.decode().catch(() => {})));
    await doc.fonts?.ready;
    return await use(doc);
  } finally { box.remove(); }
}

const short = (x) => { const t = x.textContent.trim().replace(/\s+/g, ' '); return t.length > 40 ? `${t.slice(0, 40)}…` : t; };
const direct = (x) => [...x.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
/** The elements that hold text themselves, without the inline ones within them. */
export function blocks(root) {
  const out = [];
  (function walk(x) {
    if (x.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
    if (direct(x)) { out.push(x); return; }
    [...x.children].forEach(walk);
  })(root);
  return out;
}
/** What an agent cannot see from its code: text that is cut off, runs out of the slide, covers other text, or is too small to read. */
export function faults(doc) {
  const root = doc.querySelector('.slide'), out = [], list = blocks(root).map((x) => { const r = doc.createRange(); r.selectNodeContents(x); return { x, r: r.getBoundingClientRect(), size: parseFloat(doc.defaultView.getComputedStyle(x).fontSize) }; }).filter(({ r }) => r.width && r.height);
  for (const { x, r, size } of list) {
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) out.push(`“${short(x)}” runs out of the slide (to ${Math.round(r.right)}×${Math.round(r.bottom)} of ${W}×${H})`);
    else for (let p = x; p && p !== root; p = p.parentElement) {
      const b = p.getBoundingClientRect(), s = doc.defaultView.getComputedStyle(p);
      if (s.overflow !== 'visible' && (r.right > b.right + 2 || r.bottom > b.bottom + 2)) { out.push(`“${short(x)}” is cut off by its box`); break; }
      if (/^(auto|scroll)$/.test(s.overflowY)) { out.push(`“${short(x)}” is in a box that scrolls`); break; }
    }
    if (size < 18) out.push(`“${short(x)}” has only ${Math.round(size)} px; use 22 or more`);
  }
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].r, b = list[j].r, w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w > 6 && h > 8 && !list[i].x.contains(list[j].x)) out.push(`“${short(list[i].x)}” and “${short(list[j].x)}” cover each other`);
  }
  return out.slice(0, 8);
}

/** The slide as a canvas. With `hush`, its text boxes are left out of it. */
export async function paint(doc, scale = 1) {
  const styles = [...doc.querySelectorAll('style')].map((x) => x.textContent).join('\n'), root = doc.querySelector('.slide').cloneNode(true), holder = document.createElement('div');
  holder.append(el('style', { textContent: styles }), root);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(holder)}</foreignObject></svg>`, img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = el('canvas', { width: W * scale, height: H * scale }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.scale(scale, scale); g.drawImage(img, 0, 0);
  return c;
}
export const picture = (slide, style, type = 'image/png', scale = 2) => aside(slide, style, async (doc) => (await paint(doc, scale)).toDataURL(type, 0.86));

const hex = (color) => { const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(color); return m ? { color: m.slice(1, 4).map((x) => Math.round(Number(x)).toString(16).padStart(2, '0')).join('').toUpperCase(), alpha: m[4] === undefined ? 1 : Number(m[4]) } : { color: '000000', alpha: 1 }; };
/** The text of a slide as boxes that can be edited in PowerPoint; it is made invisible in `doc`, whose picture lies behind them. */
export function boxes(doc) {
  const view = doc.defaultView, root = doc.querySelector('.slide'), out = [];
  for (const x of blocks(root)) {
    const s = view.getComputedStyle(x), range = doc.createRange();
    range.selectNodeContents(x);
    const r = range.getBoundingClientRect();
    // Turned, vertical or painted letters only look right in the picture.
    let odd = s.writingMode !== 'horizontal-tb' || /text/.test(s.webkitBackgroundClip || s.backgroundClip) || Number(s.opacity) === 0 || s.visibility === 'hidden';
    for (let p = x; p && p !== root && !odd; p = p.parentElement) { const t = view.getComputedStyle(p); odd = (t.transform !== 'none' && !/^matrix\(1, 0, 0, 1,/.test(t.transform)) || t.rotate !== 'none' || (t.scale !== 'none'); }
    if (odd || !r.width || !r.height) continue;
    const runs = [];
    (function walk(n) {
      if (n.nodeType === 3) {
        const p = view.getComputedStyle(n.parentElement), keep = /pre/.test(p.whiteSpace), text = keep ? n.data : n.data.replace(/\s+/g, ' ');
        if (text) { const { color, alpha } = hex(p.color); runs.push({ text: p.textTransform === 'uppercase' ? text.toUpperCase() : text, size: parseFloat(p.fontSize) * 0.75, color, alpha, bold: Number(p.fontWeight) >= 600, italic: p.fontStyle === 'italic', underline: /underline/.test(p.textDecorationLine), font: p.fontFamily.split(',')[0].replace(/["']/g, '').trim(), space: parseFloat(p.letterSpacing) || 0 }); }
      } else if (n.nodeName === 'BR') { if (runs.length) runs.at(-1).end = true; } else if (n.nodeType === 1 && n.namespaceURI === 'http://www.w3.org/1999/xhtml') n.childNodes.forEach(walk);
    })(x);
    if (runs.length) { runs[0].text = runs[0].text.trimStart(); runs.at(-1).text = runs.at(-1).text.trimEnd(); }
    if (!runs.some((y) => y.text)) continue;
    const line = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.3, align = { center: 'center', right: 'right', end: 'right', justify: 'justify' }[s.textAlign] ?? 'left', lines = Math.max(1, Math.round(r.height / line)), box = x.getBoundingClientRect();
    // Wrapped text keeps the width of its element, so that it breaks in the same places. One line gets some room, as fonts differ a little.
    const wide = lines > 1 ? { left: box.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), width: box.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth) } : { left: r.left, width: r.width }, room = lines > 1 ? 4 : Math.max(8, wide.width * 0.06), shift = align === 'center' ? room / 2 : align === 'right' ? room : 0;
    out.push({ x: wide.left - shift, y: r.top, w: wide.width + room, h: r.height, align, line: line * 0.75, wrap: lines > 1, runs });
    x.style.setProperty('-webkit-text-fill-color', 'transparent', 'important'); x.style.setProperty('text-shadow', 'none', 'important');
    x.querySelectorAll('*').forEach((y) => { y.style.setProperty('-webkit-text-fill-color', 'transparent', 'important'); y.style.setProperty('text-shadow', 'none', 'important'); });
  }
  return out;
}

let library = null;
const pptx = () => (library ??= new Promise((done, fail) => { const s = el('script', { src: 'vendor/pptxgen.js', onload: () => done(window.PptxGenJS), onerror: () => { library = null; fail(Error('The part that writes PowerPoint files could not be loaded.')); } }); document.head.append(s); }));
/** The deck as a PowerPoint file, in Base64. */
export async function powerpoint(deck) {
  const Maker = await pptx(), file = new Maker(), inch = (px) => px / 96;
  file.defineLayout({ name: 'deck', width: inch(W), height: inch(H) }); file.layout = 'deck'; file.title = deck.title;
  for (const slide of deck.slides) {
    const page = file.addSlide();
    await aside(slide, deck.style, async (doc) => {
      const texts = boxes(doc);
      page.addImage({ data: (await paint(doc, 2)).toDataURL('image/png'), x: 0, y: 0, w: inch(W), h: inch(H) });
      for (const t of texts) page.addText(t.runs.map((r) => ({ text: r.text, options: { fontSize: Math.round(r.size * 10) / 10, color: r.color, transparency: Math.round((1 - r.alpha) * 100), bold: r.bold, italic: r.italic, ...(r.underline ? { underline: { style: 'sng' } } : {}), fontFace: /^(system-ui|sans-serif|-apple-system|ui-sans-serif)$/.test(r.font) ? 'Segoe UI' : r.font, ...(r.space ? { charSpacing: r.space * 0.75 } : {}), ...(r.end ? { breakLine: true } : {}) } })), { x: inch(t.x), y: inch(t.y), w: inch(t.w), h: inch(t.h), align: t.align, valign: 'top', margin: 0, lineSpacing: Math.round(t.line * 10) / 10, wrap: t.wrap });
    });
    if (slide.notes) page.addNotes(slide.notes);
  }
  return file.write({ outputType: 'base64' });
}
const safe = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** One page with all slides below each other: to send, to open in a browser, and to print as a PDF. */
export const webPage = (deck) => `<!doctype html><html><head><meta charset="utf-8"><title>${safe(deck.title)}</title><meta name="viewport" content="width=${W}"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>@page{size:${W}px ${H}px;margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}html{background:#20242e}html>body{margin:0;display:grid;justify-content:center;gap:24px;padding:24px}${BASE}${deck.style}@media print{html{background:none}html>body{display:block;padding:0}.slide{break-after:page;break-inside:avoid}}</style></head><body>${deck.slides.map((x) => `<div class="slide">${x.html}</div>`).join('\n')}</body></html>`;
