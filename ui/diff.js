// Tampilan diff di panel perubahan: nomor baris lama dan baru, warna kode, bagian baris yang berubah, dan lipatan baris yang sama.
import { diffLines, el } from './render.js';
import { icon } from './icons.js';
import { MAX, lines as colored, paint } from './highlight.js';

const AROUND = 3, STEP = 200;

/** Baris-baris yang dekat dengan perubahan, dan lipatan di antaranya: { fold: [baris], about }. */
export function sections(rows, around = AROUND) {
  const near = new Uint8Array(rows.length), out = [];
  rows.forEach((r, i) => { if (r.kind !== 'same') near.fill(1, Math.max(0, i - around), i + around + 1); });
  for (let i = 0; i < rows.length;) {
    let n = i;
    if (near[i]) { while (n < rows.length && near[n]) n++; out.push({ rows: rows.slice(i, n) }); }
    // Lipatan yang hanya menyembunyikan satu dua baris lebih mengganggu daripada membantu.
    else { while (n < rows.length && !near[n]) n++; out.push(n - i < 3 ? { rows: rows.slice(i, n) } : { fold: rows.slice(i, n), about: n < rows.length ? heading(rows, n) : '' }); }
    i = n;
  }
  return out;
}

/** Fungsi atau kelas tempat perubahan berikutnya berada: baris terakhir di atasnya yang memulai sebuah blok. */
function heading(rows, end) {
  for (let i = end - 1; i >= 0; i--) if (/^[A-Za-z_$@#.[<]/.test(rows[i].text) && /[({:]\s*$|^#|^(def|class|function)\b/.test(rows[i].text)) return rows[i].text.trim().slice(0, 90);
  return '';
}

/** Memasangkan baris yang dihapus dengan penggantinya, lalu mencari bagian tengahnya yang berbeda. */
export function inner(rows) {
  const marks = new Map();
  for (let i = 0; i < rows.length;) {
    if (rows[i].kind !== 'del') { i++; continue; }
    let d = i; while (rows[d]?.kind === 'del') d++;
    let a = d; while (rows[a]?.kind === 'add') a++;
    if (d - i === a - d) for (let k = 0; k < d - i; k++) {
      const x = rows[i + k].text, y = rows[d + k].text;
      let start = 0, end = 0;
      while (start < x.length && x[start] === y[start]) start++;
      while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
      // Kalau hampir seluruh barisnya berbeda, sorotannya tidak menjelaskan apa-apa.
      if ((start + end) * 3 < Math.min(x.length, y.length)) continue;
      marks.set(rows[i + k], [start, x.length - end]);
      marks.set(rows[d + k], [start, y.length - end]);
    }
    i = Math.max(a, i + 1);
  }
  return marks;
}

/** Memotong potongan warna di batas sorotan: { list, on }. */
export function cut(parts, [from, to]) {
  const out = [[], [], []];
  let at = 0;
  for (const [kind, text] of parts) {
    for (const [i, a, b] of [[0, 0, from], [1, from, to], [2, to, Infinity]]) {
      const piece = text.slice(Math.max(0, a - at), Math.max(0, b - at));
      if (piece) out[i].push([kind, piece]);
    }
    at += text.length;
  }
  return out;
}

/** `each(line, node)` mengembalikan simpul untuk ditaruh di bawah barisnya, seperti komentar. */
export function diffTable(before, after, lang, each) {
  const clean = (t) => t.replace(/\r\n/g, '\n').replace(/\n$/, ''), a = clean(before), b = clean(after);
  const rows = diffLines(a, b, Infinity), marks = inner(rows), color = lang && a.length < MAX && b.length < MAX;
  const old = color ? colored(a, lang) : null, now = color ? colored(b, lang) : null;
  let x = 0, y = 0;
  for (const r of rows) { if (r.kind !== 'add') r.old = ++x; if (r.kind !== 'del') r.now = ++y; }

  function draw(r) {
    const parts = (r.kind === 'del' ? old?.[r.old - 1] : now?.[r.now - 1]) ?? [['', r.text]], mark = marks.get(r);
    const code = el('code');
    if (mark && mark[1] > mark[0]) { const [head, middle, tail] = cut(parts, mark); code.append(...paint(head), el('mark', {}, ...paint(middle)), ...paint(tail)); } else code.append(...paint(parts));
    const node = el('div', { className: `row ${r.kind}` }, el('span', { className: 'no', textContent: r.old ?? '' }), el('span', { className: 'no', textContent: r.now ?? '' }), code);
    return [node, ...each(r, node)];
  }
  function fold({ fold: hidden, about }) {
    const n = hidden.length, node = el('button', { type: 'button', className: 'fold', title: 'Show these lines' }, icon('unfold'), `${n} unmodified line${n === 1 ? '' : 's'}`, el('span', { textContent: about }));
    // Bagian yang dekat dengan perubahan berikutnya dibuka lebih dulu.
    node.onclick = () => { const rest = hidden.slice(0, -STEP), shown = hidden.slice(-STEP); node.replaceWith(...(rest.length ? [fold({ fold: rest, about: '' })] : []), ...shown.flatMap(draw)); };
    return node;
  }
  return el('div', { className: 'diff diff-table' }, ...sections(rows).flatMap((s) => (s.fold ? [fold(s)] : s.rows.flatMap(draw))));
}
