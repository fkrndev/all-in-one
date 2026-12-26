// Charts and drawings agents show in the conversation. A chart is drawn here from its numbers; a drawing is a page without scripts in a frame of its own.
import { el } from './render.js';
import { icon } from './icons.js';

const NS = 'http://www.w3.org/2000/svg', KINDS = ['column', 'bar', 'line'], MOST = 8;
const svg = (tag, props = {}, ...children) => { const node = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) if (v !== undefined) node.setAttribute(k, v); node.append(...children); return node; };

const words = (x, most) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
/** The chart an agent asked for, or a sentence that says what is wrong. */
export function chartOf(args) {
  const { labels, series } = args ?? {};
  if (!KINDS.includes(args?.kind)) return `kind must be one of ${KINDS.join(', ')}.`;
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > 200) return 'Give 1 to 200 labels.';
  if (!Array.isArray(series) || !series.length || series.length > MOST) return `Give 1 to ${MOST} series. Put the smallest ones together as “Other”.`;
  if (args.kind === 'bar' && labels.length > 40) return 'A bar chart has room for 40 labels. Use column or line, or show fewer.';
  const all = [];
  for (const [i, x] of series.entries()) {
    if (!Array.isArray(x?.values) || x.values.length !== labels.length) return `Series ${i + 1} needs one value for each label.`;
    if (x.values.some((v) => v !== null && !Number.isFinite(v))) return `Series ${i + 1} has a value that is not a number. Use null for a gap.`;
    all.push({ name: words(x.name, 60) || `Series ${i + 1}`, values: x.values });
  }
  const stacked = args.stacked === true && args.kind !== 'line' && all.length > 1;
  if (stacked && all.some((x) => x.values.some((v) => v < 0))) return 'Values below zero cannot be stacked.';
  const target = Number.isFinite(args.target?.value) ? { name: words(args.target.name, 40) || 'Target', value: args.target.value } : null;
  return { kind: args.kind, title: words(args.title, 120), labels: labels.map((x) => words(x, 60)), series: all, unit: words(args.unit, 12), stacked, target };
}

/** Round numbers for an axis that holds `low` and `high`. */
export function ticks(low, high, about = 4) {
  if (low === high) high = low + 1;
  const raw = (high - low) / about, ten = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((x) => x * ten).find((x) => x >= raw * 0.999), out = [];
  for (let v = Math.floor(low / step + 1e-9) * step; ; v += step) { out.push(Number(v.toPrecision(12))); if (v >= high - step * 1e-9) return out; }
}
export function amount(n, compact = Math.abs(n) >= 10_000) {
  if (!compact) return n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1 });
  return n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
}
const full = (n, unit) => (n === null ? '–' : `${n.toLocaleString('en-US', { maximumFractionDigits: 3 })}${unit ? (unit === '%' ? '%' : ` ${unit}`) : ''}`);

/** Rounded only at the end of the data. */
function block(x, y, w, h, side) {
  const r = Math.min(4, w / 2, h / 2);
  if (side === 'none') return `M${x} ${y}h${w}v${h}h${-w}z`;
  if (side === 'top') return `M${x} ${y + h}v${r - h}a${r} ${r} 0 0 1 ${r} ${-r}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - r}z`;
  if (side === 'bottom') return `M${x} ${y}v${h - r}a${r} ${r} 0 0 0 ${r} ${r}h${w - 2 * r}a${r} ${r} 0 0 0 ${r} ${-r}v${r - h}z`;
  if (side === 'left') return `M${x + w} ${y}h${r - w}a${r} ${r} 0 0 0 ${-r} ${r}v${h - 2 * r}a${r} ${r} 0 0 0 ${r} ${r}h${w - r}z`;
  return `M${x} ${y}h${w - r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${r - w}z`;
}

/** The figure for a chart from `chartOf`. */
export function chart(c) {
  const many = c.series.length > 1, plot = el('div', { className: 'plot' }), tip = el('div', { className: 'plot-tip', hidden: true }), node = el('figure', { className: 'chart' });
  const key = (i) => { const k = el('i', { className: `key ${c.kind}` }); k.style.setProperty('--ink', `var(--series-${i + 1})`); return k; };
  const table = el('div', { className: 'chart-table', hidden: true }, el('table', {}, el('thead', {}, el('tr', {}, el('th'), ...c.series.map((s) => el('th', { textContent: s.name })))),
    el('tbody', {}, ...c.labels.map((label, i) => el('tr', {}, el('th', { textContent: label }), ...c.series.map((s) => el('td', { textContent: full(s.values[i], c.unit) })))), ...(c.target ? [el('tr', {}, el('th', { textContent: c.target.name }), el('td', { colSpan: c.series.length, textContent: full(c.target.value, c.unit) }))] : []))));
  const swap = el('button', { type: 'button', className: 'chart-swap', textContent: 'Table', ariaPressed: 'false', onclick: () => { const on = table.hidden; table.hidden = !on; plot.hidden = on; swap.ariaPressed = String(on); swap.textContent = on ? 'Chart' : 'Table'; } });
  node.append(el('figcaption', {}, el('strong', { textContent: c.title }), swap), ...(many ? [el('div', { className: 'legend' }, ...c.series.map((s, i) => el('span', {}, key(i), s.name)))] : []), plot, table);
  plot.append(tip);

  const sums = c.stacked ? c.labels.map((_, i) => c.series.reduce((a, s) => a + (s.values[i] ?? 0), 0)) : c.series.flatMap((s) => s.values).filter((v) => v !== null);
  const low = Math.min(...sums, c.target?.value ?? Infinity, c.kind === 'line' ? Infinity : 0), high = Math.max(...sums, c.target?.value ?? -Infinity, c.kind === 'line' ? -Infinity : 0);
  // A line may leave zero out when all values lie far from it; bars never do, because their length is the value.
  const from = c.kind === 'line' && low > 0 && low > high * 0.6 ? low : Math.min(0, low), scale = ticks(sums.length ? from : 0, sums.length ? Math.max(high, from) : 1), min = scale[0], max = scale.at(-1), short = scale.some((v) => Math.abs(v) >= 10_000);

  function draw(width) {
    const flat = c.kind === 'bar', group = c.stacked ? 1 : c.series.length, longest = Math.max(...c.labels.map((x) => x.length));
    const row = Math.max(26, (c.kind === 'line' ? 0 : group * 14) + 12), left = flat ? Math.min(width * 0.36, longest * 6.6 + 14) : Math.max(...scale.map((v) => amount(v, short).length)) * 7 + 14, right = flat ? 52 : 14, top = c.target ? 24 : 16, bottom = 24;
    const height = flat ? c.labels.length * row + top + bottom : 230, w = Math.max(60, width - left - right), h = height - top - bottom, span = max - min;
    const at = (v) => (flat ? left + ((v - min) / span) * w : top + h - ((v - min) / span) * h), slot = (flat ? h : w) / c.labels.length, mid = (i) => (flat ? top : left) + slot * (i + 0.5);
    const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${c.title || 'Chart'}. The numbers are in the table.` }), text = (x, y, words, more = {}) => svg('text', { x, y, ...more }, words);
    for (const v of scale) root.append(flat ? svg('line', { class: v === 0 ? 'base' : 'grid', x1: at(v), x2: at(v), y1: top, y2: top + h }) : svg('line', { class: v === 0 ? 'base' : 'grid', x1: left, x2: left + w, y1: at(v), y2: at(v) }),
      flat ? text(at(v), height - 6, amount(v, short), { 'text-anchor': 'middle' }) : text(left - 8, at(v) + 4, amount(v, short), { 'text-anchor': 'end' }));
    // As many labels as fit side by side, always with the last one.
    const every = flat ? 1 : Math.max(1, Math.ceil((Math.min(longest, 14) * 6.6 + 12) / slot));
    c.labels.forEach((label, i) => { if (!flat && (c.labels.length - 1 - i) % every) return; const cut = flat ? Math.floor((left - 14) / 6.4) : 14, shown = label.length > cut ? `${label.slice(0, cut - 1)}…` : label; root.append(flat ? text(left - 8, mid(i) + 4, shown, { 'text-anchor': 'end' }) : text(Math.min(mid(i), width - shown.length * 3.2 - 2), height - 6, shown, { 'text-anchor': 'middle' })); });
    const guide = svg('line', { class: 'guide', y1: top, y2: top + h, visibility: 'hidden' }), lit = svg('g', {});
    if (c.kind === 'line') root.append(guide);

    if (c.kind === 'line') c.series.forEach((s, n) => {
      let path = '', open = false;
      s.values.forEach((v, i) => { if (v === null) { open = false; return; } path += `${open ? 'L' : 'M'}${mid(i).toFixed(1)} ${at(v).toFixed(1)}`; open = true; });
      root.append(svg('path', { class: 'series-line', d: path, style: `--ink:var(--series-${n + 1})` }));
      // One value alone between two gaps would otherwise be out of sight.
      s.values.forEach((v, i) => { if (v !== null && (i === s.values.length - 1 || ((s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null))) root.append(svg('circle', { class: 'series-dot', cx: mid(i), cy: at(v), r: 4, style: `--ink:var(--series-${n + 1})` })); });
    });
    else c.labels.forEach((_, i) => {
      const room = Math.min(24, (slot - 6) / group - (group > 1 ? 2 : 0)), size = Math.max(1.5, room), start = mid(i) - (group * size + (group - 1) * 2) / 2, last = c.series.findLastIndex((s) => s.values[i]);
      let up = 0;
      c.series.forEach((s, n) => {
        const v = s.values[i];
        if (!v) return;
        const a = c.stacked ? up : 0, b = a + v, p = start + (c.stacked ? 0 : n * (size + 2)), gap = c.stacked && n !== last ? 2 : 0, long = Math.max(0.5, Math.abs(at(b) - at(a)) - gap), end = c.stacked && n !== last ? 'none' : flat ? (v < 0 ? 'left' : 'right') : v < 0 ? 'bottom' : 'top';
        up = b;
        root.append(svg('path', { class: 'series-bar', style: `--ink:var(--series-${n + 1})`, d: flat ? block(Math.min(at(a), at(b)), p, long, size, end) : block(p, Math.min(at(a), at(b)) + gap, size, long, end) }));
        // One series has its value at the end, as long as that stays readable.
        if (group === 1 && !c.stacked && (flat || slot > 34) && c.labels.length <= 24) root.append(flat ? text(at(b) + (v < 0 ? -6 : 6), mid(i) + 4, amount(v), { class: 'value', 'text-anchor': v < 0 ? 'end' : 'start' }) : text(mid(i), at(b) + (v < 0 ? 14 : -5), amount(v), { class: 'value', 'text-anchor': 'middle' }));
      });
    });
    if (c.target) root.append(flat ? svg('line', { class: 'target', x1: at(c.target.value), x2: at(c.target.value), y1: top, y2: top + h }) : svg('line', { class: 'target', x1: left, x2: left + w, y1: at(c.target.value), y2: at(c.target.value) }),
      flat ? text(Math.min(at(c.target.value), width - 60), 14, `${c.target.name} ${full(c.target.value, c.unit)}`, { 'text-anchor': 'middle' }) : text(left + w, at(c.target.value) - 5, `${c.target.name} ${full(c.target.value, c.unit)}`, { 'text-anchor': 'end' }));
    root.append(lit);

    let now = null;
    function point(i) {
      if (i === now) return;
      now = i;
      lit.replaceChildren();
      guide.setAttribute('visibility', i === null ? 'hidden' : 'visible');
      tip.hidden = i === null;
      if (i === null) return;
      guide.setAttribute('x1', mid(i)); guide.setAttribute('x2', mid(i));
      if (c.kind === 'line') c.series.forEach((s, n) => { if (s.values[i] !== null) lit.append(svg('circle', { class: 'series-dot', cx: mid(i), cy: at(s.values[i]), r: 5, style: `--ink:var(--series-${n + 1})` })); });
      else lit.append(flat ? svg('rect', { class: 'band', x: left, y: mid(i) - slot / 2, width: w, height: slot }) : svg('rect', { class: 'band', x: mid(i) - slot / 2, y: top, width: slot, height: h }));
      tip.replaceChildren(el('strong', { textContent: c.labels[i] }), ...c.series.map((s, n) => el('div', {}, ...(many ? [key(n)] : []), el('b', { textContent: full(s.values[i], c.unit) }), ...(many ? [el('span', { textContent: s.name })] : []))), ...(c.stacked ? [el('div', {}, el('b', { textContent: full(sums[i], c.unit) }), el('span', { textContent: 'Total' }))] : []));
      const x = flat ? left + w / 2 : mid(i), wide = tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(width - wide, x + (flat ? 0 : x > width / 2 ? -wide - 12 : 12)))}px`;
      tip.style.top = `${flat ? Math.min(mid(i) + slot / 2 + 2, height - tip.offsetHeight) : top}px`;
    }
    root.onpointermove = (e) => { const r = root.getBoundingClientRect(), p = flat ? (e.clientY - r.top) * (height / r.height) - top : (e.clientX - r.left) * (width / r.width) - left, i = Math.floor(p / slot); point(i >= 0 && i < c.labels.length ? i : null); };
    root.onpointerleave = () => point(null);
    // The same with the keyboard.
    root.setAttribute('tabindex', '0');
    root.onkeydown = (e) => { const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (step) { e.preventDefault(); point(Math.max(0, Math.min(c.labels.length - 1, (now ?? (step > 0 ? -1 : c.labels.length)) + step))); } };
    root.onblur = () => point(null);
    plot.querySelector('svg')?.remove();
    plot.prepend(root);
  }
  let drawn = 0;
  new ResizeObserver(() => { const width = Math.floor(plot.clientWidth); if (width > 80 && width !== drawn) draw(drawn = width); }).observe(plot);
  return node;
}

/** The drawing an agent asked for, or what is wrong. */
export function drawingOf(args) {
  const html = String(args?.html ?? '');
  if (!html.trim()) return 'Give the html.';
  if (html.length > 400_000) return 'The html is too large. Keep it below 400 KB.';
  return { title: words(args.title, 120), html };
}
/** Scripts do not run in it, and nothing is loaded from elsewhere: the frame has no permission for the first, and the app's own policy forbids the second. */
export function drawing({ title, html }) {
  const frame = el('iframe', { title: title || 'Drawing', className: 'drawing' }), node = el('figure', { className: 'chart' }, el('figcaption', {}, el('strong', { textContent: title }), el('button', { type: 'button', className: 'chart-swap', title: 'Larger', ariaLabel: 'Larger', onclick: () => { node.classList.toggle('large'); fit(); } }, icon('eye'))), frame);
  // Without scripts inside, this only lets the app measure how high the page is.
  frame.setAttribute('sandbox', 'allow-same-origin');
  const look = getComputedStyle(document.documentElement), dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const scheme = document.documentElement.style.colorScheme || (dark ? 'dark' : 'light'), text = scheme === 'dark' ? '#e8ebf2' : '#1b2130';
  // Only a page with the same scheme as its frame may be transparent.
  frame.style.colorScheme = scheme;
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>:root{color-scheme:${scheme};--text:${text};--accent:${look.getPropertyValue('--accent') || '#3b7bea'}}body{margin:0;padding:4px;font:14px/20px "Segoe UI",system-ui,sans-serif;color:${text};background:transparent}svg,img{max-width:100%;height:auto}</style>${html}`;
  function fit() { const body = frame.contentDocument?.body; if (body) frame.style.height = `${Math.max(60, Math.min(node.classList.contains('large') ? 2000 : 520, body.scrollHeight + 2))}px`; }
  frame.onload = () => { fit(); new ResizeObserver(fit).observe(frame); };
  return node;
}
