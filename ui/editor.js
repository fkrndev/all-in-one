// Editor teks di panel file. Isi di disk bisa berubah kapan saja karena agent ikut bekerja, jadi editor selalu ingat
// isi yang menjadi dasarnya, dan tidak pernah menimpa isi lain tanpa pilihan pengguna.
import { el } from './render.js';
import { MAX, paint, tokens } from './highlight.js';

/** Alasan file ini tidak bisa disunting tanpa merusaknya, atau `null`. */
export const unsafe = (text) => (text.includes('\uFFFD') ? 'This file is not UTF-8 text, so editing it here could damage it.' : text.includes('\r') ? 'This file has unusual line endings, so editing it here could damage it.' : null);

/** `save(text, before)` menjawab apakah tersimpan; `false` berarti isi di disk sudah lain. */
export function editor({ text, line = 0, name, lang = null, save, read, changed, guard }) {
  let base = text, busy = 0, count = 0;
  const field = el('textarea', { className: 'code-edit', value: text, spellcheck: false, ariaLabel: `Edit ${name}`, wrap: 'off', autocomplete: 'off' });
  // Warnanya digambar di belakang kotak teks yang tulisannya transparan; ukurannya harus persis sama.
  const colors = el('pre', { className: 'code-paint', ariaHidden: 'true' });
  let painted = null, frame = 0;
  const colored = () => Boolean(lang) && field.value.length < MAX;
  function color() {
    colors.hidden = false;
    field.classList.toggle('see-through', colored());
    if (!colored()) { colors.replaceChildren(); painted = null; return; }
    if (painted === field.value) return;
    painted = field.value;
    colors.replaceChildren(...paint(tokens(painted, lang)), '\n');
  }
  const numbers = el('div', { className: 'line-numbers', ariaHidden: 'true' }), notice = el('div', { className: 'clash', role: 'alert', hidden: true });
  const node = el('div', { className: 'file-editor' }, notice, el('div', { className: 'edit-area' }, el('div', { className: 'gutter' }, numbers), el('div', { className: 'edit-stack' }, colors, field)));
  const dirty = () => field.value !== base;
  const scrolled = () => { numbers.style.transform = `translateY(${-field.scrollTop}px)`; colors.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`; };
  function count1() {
    const lines = field.value.split('\n').length;
    if (lines !== count) { count = lines; numbers.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n'); }
    // Tulisannya transparan, jadi warnanya harus ikut di gambar yang sama; hanya file besar yang ditunda.
    if (field.value.length < 40_000) color();
    else if (painted !== field.value) { clearTimeout(frame); frame = setTimeout(color, 250); field.classList.remove('see-through'); colors.hidden = true; }
    scrolled();
  }

  function replace(next) {
    const { scrollTop, selectionStart } = field;
    field.value = base = next;
    field.setSelectionRange(selectionStart, selectionStart);
    count1();
    field.scrollTop = scrollTop;
  }
  /** Isi di disk berbeda dari dasar suntingan: pengguna yang memilih. `null` berarti filenya hilang. */
  function clash(disk) {
    notice.hidden = false;
    notice.replaceChildren(el('span', { textContent: disk === null ? 'This file was deleted or can no longer be read as text.' : 'This file changed on disk while you were editing.' }),
      ...(disk === null ? [] : [el('button', { type: 'button', textContent: 'Load it', title: 'Your edits are discarded', onclick: () => { replace(disk); settle(); } })]),
      el('button', { type: 'button', textContent: 'Keep mine', title: 'Saving replaces what is on disk now', onclick: () => { base = disk; settle(); field.focus(); } }));
    changed();
  }
  function settle() { notice.hidden = true; changed(); }

  /** Dipanggil setiap kali agent mungkin mengubah file. */
  async function refresh() {
    const mark = ++busy, disk = await read();
    if (mark !== busy) return;
    if (disk === base) { if (!notice.hidden) settle(); return; }
    if (disk !== null && (!dirty() || disk === field.value)) { replace(disk); return settle(); }
    clash(disk);
  }
  async function store() {
    if (!dirty() || !notice.hidden) return;
    busy++;
    const mine = field.value;
    await guard(async () => {
      if (await save(mine, base)) { base = mine; busy++; changed(true); } else await refresh();
    });
  }

  field.oninput = () => { count1(); changed(); };
  field.onscroll = scrolled;
  field.onkeydown = (e) => {
    const insert = (value) => { e.preventDefault(); document.execCommand('insertText', false, value); };
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); return store(); }
    // Esc di sini hanya keluar dari editor, bukan menghentikan agent. Itu juga jalan keluar bagi pengguna papan ketik.
    if (e.key === 'Escape') { e.stopPropagation(); return field.blur(); }
    if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const before = field.value.slice(0, field.selectionStart), row = before.slice(before.lastIndexOf('\n') + 1);
    if (e.key === 'Tab' && !e.shiftKey) insert(/^\t/m.test(field.value) ? '\t' : '  ');
    else if (e.key === 'Enter') insert(`\n${/^[ \t]*/.exec(row)[0]}`);
  };
  count1();
  return {
    node, dirty, save: store, refresh, blocked: () => !notice.hidden, value: () => field.value,
    /** Mulai di baris yang tadi sedang dilihat. */
    focus() {
      const at = text.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
      field.focus({ preventScroll: true });
      field.setSelectionRange(at, at);
      field.scrollTop = line * 18;
      scrolled();
    },
    line: () => Math.round(field.scrollTop / 18),
  };
}
