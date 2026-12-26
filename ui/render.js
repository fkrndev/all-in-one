// Pure functions for Markdown and diffs. Markdown always becomes DOM nodes,
// never raw HTML, so an answer cannot insert elements.

import { MAX, langOf, paint, tokens } from './highlight.js';
import { icon } from './icons.js';
import { formula, looksLikeMath } from './math.js';

/** Diff lines: { kind: 'same' | 'add' | 'del' | 'gap', text, at }. `at` is the line number; for removed lines, the old one. */
export function diffLines(before, after, context = 3) {
  const split = (t) => (t ? t.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);
  const a = split(before), b = split(after);
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end);

  const line = (kind) => (text) => ({ kind, text });
  const lines = a.slice(0, start).map(line('same'));
  if (x.length * y.length > 1_000_000) {
    lines.push(...x.map(line('del')), ...y.map(line('add')));
  } else {
    // The length of the longest common sequence from every position to the end.
    const w = y.length + 1, lcs = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { lines.push(line('same')(x[i++])); j++; }
      else if (i < x.length && (j === y.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) lines.push(line('del')(x[i++]));
      else lines.push(line('add')(y[j++]));
    }
  }
  lines.push(...a.slice(a.length - end).map(line('same')));
  let old = 0, now = 0;
  for (const l of lines) { if (l.kind !== 'add') old++; if (l.kind !== 'del') now++; l.at = l.kind === 'del' ? old : now; }

  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => { if (l.kind !== 'same') near.fill(1, Math.max(0, i - context), i + context + 1); });
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (near[i]) { out.push(lines[i]); continue; }
    let n = i;
    while (n < lines.length && !near[n]) n++;
    out.push({ kind: 'gap', text: `⋯ ${n - i} unchanged line${n - i === 1 ? '' : 's'}` });
    i = n - 1;
  }
  return out;
}

const MATH = [['$$', '$$'], ['\\[', '\\]']];
/** A formula on lines of its own that begins at line `i`: `{ tex, next }`. Null while its end has not arrived. */
function display(lines, i) {
  const first = lines[i].trim(), [open, close] = MATH.find(([o]) => first.startsWith(o)) ?? [];
  if (!open) return null;
  for (let n = i, text = first.slice(open.length); n < Math.min(lines.length, i + 60); text += `\n${lines[++n] ?? ''}`) if (text.trimEnd().endsWith(close)) { const tex = text.trimEnd().slice(0, -close.length).trim(); return tex && !tex.includes(close) ? { tex, next: n + 1 } : null; }
  return null;
}

const BLOCK = /^(\s*```|\s*>|#{1,6} |\s*([-*+]|\d+[.)]) |\s*\|)/;

/** Simple Markdown as a list of blocks. */
export function parse(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n'), blocks = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; }
    else if ((m = l.match(/^\s*(`{3,})/))) {
      const code = [], label = l.trim().slice(m[1].length).trim().split(/[\s:{]/)[0];
      for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]);
      i++;
      if (/^(math|latex-math)$/i.test(label)) blocks.push({ type: 'math', text: code.join('\n') });
      else blocks.push({ type: 'code', text: code.join('\n'), ...(langOf(label) ? { lang: langOf(label) } : {}) });
    } else if ((m = display(lines, i))) {
      blocks.push({ type: 'math', text: m.tex });
      i = m.next;
    } else if (/^\s*>/.test(l)) {
      const inner = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) inner.push(lines[i].replace(/^\s*> ?/, ''));
      blocks.push({ type: 'quote', sub: parse(inner.join('\n')) });
    } else if ((m = l.match(/^#{1,6} +(.*)/))) { blocks.push({ type: 'heading', text: m[1] }); i++; }
    else if ((m = l.match(/^\s*([-*+]|\d+[.)]) /))) {
      const ordered = /\d/.test(m[1]), items = [], first = parseInt(m[1]) || 1, base = l.search(/\S/), kids = [];
      for (; i < lines.length && lines[i].trim(); i++) {
        // What is indented further is a list within the last item.
        const deep = lines[i].search(/\S/) > base + 1;
        if (items.length && deep && (kids[items.length - 1] || /^\s*([-*+]|\d+[.)]) /.test(lines[i])) && !/^\s*```/.test(lines[i])) { (kids[items.length - 1] ??= []).push(lines[i]); continue; }
        const item = lines[i].match(/^\s*([-*+]|\d+[.)]) +(.*)/);
        if (item && /\d/.test(item[1]) !== ordered && !/^\s/.test(lines[i])) break;
        if (item) items.push(item[2]);
        else if (/^\s*```/.test(lines[i])) break;
        else items[items.length - 1] += '\n' + lines[i].trim();
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items: items.map((t, n) => (kids[n] ? { text: t, sub: parse(kids[n].join('\n')) } : t)), first });
    } else if (l.trim().startsWith('|') && /^\s*\|?[\s:|-]+$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('-')) {
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(l), rows = [];
      for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(cells(lines[i]));
      blocks.push({ type: 'table', head, rows });
    } else {
      const p = [l];
      for (i++; i < lines.length && lines[i].trim() && !BLOCK.test(lines[i]) && !display(lines, i); i++) p.push(lines[i]);
      blocks.push({ type: 'p', text: p.join('\n') });
    }
  }
  return blocks;
}

/** Pieces of text: { kind: 'text' | 'math' | 'code' | 'strong' | 'em' | 'link', text, url? }. */
export function inline(text) {
  const out = [], re = /`([^`]+)`|\*\*(.+?)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|\[([^\]\n]+)\]\((?:<([^>\n]+)>|([^)\s]+))\)|\\\((.+?)\\\)|\$\$([^$\n]+)\$\$|(?<![\\\w$])\$([^$\n]+)\$(?![\w$])/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m[9] !== undefined && !looksLikeMath(m[9])) continue;
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) });
    if (m[1]) out.push({ kind: 'code', text: m[1] });
    else if (m[2]) out.push({ kind: 'strong', text: m[2] });
    else if (m[3]) out.push({ kind: 'em', text: m[3] });
    else if (m[7] ?? m[8] ?? m[9]) out.push({ kind: 'math', text: (m[7] ?? m[8] ?? m[9]).trim(), source: m[0] });
    else out.push({ kind: 'link', text: m[4], url: m[5] ?? m[6] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** `each(line, node)` may change its line and return nodes to put below it. */
export const diffView = (before, after, each = null, lang = null) => el('pre', { className: 'diff' }, ...diffLines(before, after).flatMap((l) => {
  const node = el('div', { className: l.kind }, ({ add: '+ ', del: '- ', same: '  ', gap: '' })[l.kind], ...(lang && l.kind !== 'gap' && l.text.length < 2000 ? paint(tokens(l.text, lang)) : [l.text]));
  return [node, ...(each && l.kind !== 'gap' ? each(l, node) : [])];
}));

const spans = (text) => inline(text).map((s) => {
  if (s.kind === 'text') return s.text;
  if (s.kind === 'math') return formula(s.text, false, s.source);
  if (s.kind === 'link') return el('a', { href: s.url, title: s.url, textContent: s.text });
  if (s.kind === 'code') return el('code', { textContent: s.text });
  return el(s.kind, {}, ...spans(s.text));
});

export const markdown = (text) => draw(parse(text));

/** Blocks with these names hold commands, not output. */
const SHELL = /^(powershell|pwsh|ps1?|bash|sh|shell|zsh|cmd|bat|batch)$/i;
const blocksOf = new WeakMap();
const same = (a, b) => a.type === b.type && a.text === b.text && a.lang === b.lang && (a.text !== undefined || JSON.stringify(a) === JSON.stringify(b));
/** For an answer still streaming in: settled blocks are left alone, and only the end is drawn again. */
export function markdownInto(node, text) {
  const now = parse(text), before = blocksOf.get(node) ?? [];
  let keep = 0;
  while (keep < now.length && keep < before.length && same(now[keep], before[keep])) keep++;
  while (node.childNodes.length > keep) node.lastChild.remove();
  node.append(...draw(now.slice(keep)));
  blocksOf.set(node, now);
}

const listItem = (t) => (typeof t === 'string' ? el('li', {}, ...spans(t)) : el('li', {}, ...spans(t.text), ...draw(t.sub)));
function draw(blocks) {
  return blocks.map((b) => {
    switch (b.type) {
      case 'code': return el('div', { className: 'code' }, ...(SHELL.test(b.lang ?? '') && b.text.trim() ? [el('button', { className: 'run-code', title: 'Run in the terminal', ariaLabel: 'Run in the terminal' }, icon('play'))] : []), el('button', { className: 'copy', textContent: 'Copy' }), el('pre', {}, el('code', {}, ...(b.lang && b.text.length < MAX ? paint(tokens(b.text, b.lang)) : [b.text]))));
      case 'math': return formula(b.text, true, b.text);
      case 'quote': return el('blockquote', {}, ...draw(b.sub));
      case 'heading': return el('h3', {}, ...spans(b.text));
      case 'ul': return el('ul', {}, ...b.items.map(listItem));
      case 'ol': return el('ol', { start: b.first }, ...b.items.map(listItem));
      case 'table': {
        const row = (tag) => (cells) => el('tr', {}, ...cells.map((c) => el(tag, {}, ...spans(c))));
        return el('table', {}, row('th')(b.head), ...b.rows.map(row('td')));
      }
      default: return el('p', {}, ...spans(b.text));
    }
  });
}
