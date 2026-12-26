// The message box: suggestions for `/` commands and `@` files, and attachments.
import { el, markdown } from './render.js';
import { trigger, rank, mention, mentions, fileUri } from './match.js';
import { inward } from './place.js';
import { keysIn } from './keys.js';

const { invoke } = window.__TAURI__.core;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const MAX_IMAGE = 10_000_000;
/** Characters; a pasted text that is longer becomes a file. */
export const BULKY = 32_000;

/** Whether a text was written as Markdown: one clear sign, or a list of several points. */
export function formatted(text) {
  if (/^#{1,6}\s+\S|^```|^\|.+\|\s*$|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]+\)/m.test(text)) return true;
  return (text.match(/^\s*(?:[-*]|\d+[.)])\s+\S/gm) ?? []).length > 1;
}
/** What Shift+Enter does at the end of a list item: `add` the next mark, or `drop` one that stayed empty. Null when it is no list. */
export function nextItem(line) {
  const m = line.match(/^(\s*)(?:(\d{1,4})([.)])|([-*]))\s(.*)$/);
  if (!m) return null;
  return m[5].trim() ? { add: `\n${m[1]}${m[2] ? `${Number(m[2]) + 1}${m[3]}` : m[4]} ` } : { drop: line.length };
}

export function composer({ input, menu, chips, shown: view, look, folder, folders, commands, changed, submit, failed, secure = async () => null, bulky = async () => null, history = async () => [] }) {
  let attachments = [], files = [], shown = [], at = 0, active = null, turn = 0;

  // ---- Suggestions ----

  /** Project files with relative paths, and files from extra folders with full paths. */
  async function listAll() {
    const list = (cwd) => invoke('list_files', { cwd }).catch(() => []);
    const extra = await Promise.all(folders().map(async (dir) => (await list(dir)).map((path) => `${dir.replaceAll('\\', '/')}/${path}`)));
    return [...await list(folder()), ...extra.flat()];
  }

  async function suggest() {
    const mine = ++turn, found = trigger(input.value, input.selectionStart);
    if (!found || (found.kind === 'file' && !folder())) return hide();
    if (found.kind === 'file' && active?.kind !== 'file') files = await listAll();
    if (mine !== turn) return;
    const list = found.kind === 'file'
      ? rank(files, found.query).map((path) => ({ label: path, insert: mention(path) }))
      : rank(commands(), found.query, (c) => c.name, 50).map((c) => ({ label: `/${c.name}`, hint: c.description, insert: `/${c.name}` }));
    if (!list.length) return hide();
    active = found; shown = list; at = 0;
    draw();
  }

  function draw() {
    menu.replaceChildren(...shown.map((x, i) => {
      const row = el('li', { id: `suggestion-${i}`, role: 'option', ariaSelected: String(i === at), title: x.hint ?? x.label, onclick: () => choose(i) }, el('b', { textContent: x.label }));
      if (x.hint) row.append(el('span', { textContent: x.hint }));
      return row;
    }));
    menu.hidden = false;
    input.setAttribute('aria-activedescendant', `suggestion-${at}`);
    menu.children[at].scrollIntoView({ block: 'nearest' });
  }

  function hide() {
    turn++;
    active = null;
    menu.hidden = true;
    input.removeAttribute('aria-activedescendant');
  }

  function choose(i) {
    input.setRangeText(shown[i].insert + ' ', active.from, active.to, 'end');
    hide();
    input.focus();
    update();
  }

  let recalled = null;
  async function recall(step) {
    const before = input.value, all = recalled?.all ?? (await history()), at = (recalled?.at ?? 0) + step;
    if (input.value !== before || at > all.length) return;
    recalled = at > 0 ? { all, at, text: all[all.length - at] } : null;
    input.value = recalled?.text ?? '';
    input.setSelectionRange(input.value.length, input.value.length);
    update();
  }

  menu.onmousedown = (e) => e.preventDefault();
  input.addEventListener('blur', hide);
  input.addEventListener('input', () => { update(); suggest(); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (active) {
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (move) { e.preventDefault(); at = (at + move + shown.length) % shown.length; return draw(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return hide(); }
      // A command that is already typed in full is sent right away.
      const complete = active.kind === 'command' && shown[at].insert === input.value.trim();
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !complete)) { e.preventDefault(); return choose(at); }
    }
    // In an empty box the arrows bring back earlier messages, until one of them is changed.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.ctrlKey && !e.altKey && !attachments.length && (recalled ? input.value === recalled.text : e.key === 'ArrowUp' && !input.value)) { e.preventDefault(); return recall(e.key === 'ArrowUp' ? 1 : -1); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); hide(); submit(e.ctrlKey); }
    if (e.key === 'Enter' && e.shiftKey && input.selectionStart === input.selectionEnd) {
      const from = input.value.lastIndexOf('\n', input.selectionStart - 1) + 1, next = nextItem(input.value.slice(from, input.selectionStart));
      if (!next) return;
      e.preventDefault();
      // This way Ctrl+Z still works.
      if (next.add) document.execCommand('insertText', false, next.add);
      else { input.setSelectionRange(from, input.selectionStart); document.execCommand('delete'); }
    }
  });

  // ---- How it will look ----

  let seen = null;
  function present(on) {
    seen = on ? input.value : null;
    view.hidden = !on;
    input.hidden = on;
    look.ariaPressed = String(on);
    look.title = look.ariaLabel = on ? 'Edit the text' : 'Show how it will look';
    if (on) { view.replaceChildren(...markdown(input.value)); view.scrollTop = 0; view.focus(); } else { view.replaceChildren(); input.focus(); update(); }
  }
  look.onclick = () => present(seen === null);
  // A click goes on editing, unless text was selected or a link was meant.
  view.onclick = (e) => { if (!e.target.closest('a, button') && !String(view.ownerDocument.getSelection())) present(false); };
  view.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target === view) { e.preventDefault(); return submit(e.ctrlKey); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return present(false); }
    // Typing goes on at the end.
    if ((e.key.length === 1 || e.key === 'Backspace') && !e.ctrlKey && !e.altKey && !e.metaKey) { present(false); input.setSelectionRange(input.value.length, input.value.length); }
  };

  // ---- Attachments ----

  function drawChips() {
    chips.replaceChildren(...attachments.map((a) => el('span', { className: 'chip', title: a.quote ?? a.path ?? a.name },
      ...(a.data ? [el('img', { src: `data:${a.mimeType};base64,${a.data}`, alt: '' })] : []), a.name,
      el('button', { type: 'button', textContent: '×', title: 'Remove attachment', onclick: () => { attachments = attachments.filter((x) => x !== a); drawChips(); changed(); } }))));
    chips.hidden = !attachments.length;
  }

  async function addPaths(paths) {
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop();
      try {
        attachments.push({ name, ...(IMAGE.test(name) ? await invoke('read_image', { path }) : { path }) });
      } catch (error) { failed(`${name}: ${error}`); }
    }
    drawChips();
    changed();
  }

  let plainly = false;
  input.addEventListener('keydown', (e) => { plainly = e.ctrlKey && e.shiftKey && e.code === 'KeyV'; });
  input.addEventListener('paste', async (e) => {
    const text = e.clipboardData.getData('text/plain');
    // Keys do not belong in a conversation. Ctrl+Shift+V pastes them as they are.
    const found = plainly ? { keys: [] } : keysIn(text);
    if (found.keys.length) {
      e.preventDefault();
      const [from, to] = [input.selectionStart, input.selectionEnd], put = await secure(found, text);
      if (put) { input.setRangeText(put, from, to, 'end'); input.focus(); update(); }
      return;
    }
    // A long log would fill the message, so it goes along as a file.
    if (!plainly && text.length > BULKY) {
      e.preventDefault();
      const [from, to] = [input.selectionStart, input.selectionEnd], kept = await bulky(text);
      if (kept) { attachments.push(kept); drawChips(); changed(); } else input.setRangeText(text, from, to, 'end');
      input.focus();
      return update();
    }
    // The browser inserts it first.
    if (text.includes('\n') && formatted(text)) setTimeout(() => { if (seen === null && formatted(input.value)) present(true); });
    const images = [...e.clipboardData.files].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (!images.length) return;
    e.preventDefault();
    for (const file of images) {
      if (file.size > MAX_IMAGE) { failed('Image is larger than 10 MB'); continue; }
      const url = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); });
      attachments.push({ name: file.name || 'image', mimeType: file.type, data: url.slice(url.indexOf(',') + 1) });
    }
    drawChips();
    changed();
  });

  function update() {
    if (recalled && input.value !== recalled.text) recalled = null;
    // The text was changed from outside, for example sent or replaced by another session's draft.
    if (seen !== null && input.value !== seen) { seen = null; view.hidden = true; input.hidden = false; view.replaceChildren(); look.ariaPressed = 'false'; }
    look.hidden = !formatted(input.value);
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight + 2}px`;
    changed();
  }

  return {
    addPaths, update,
    /** A message quoted below the text: { name, quote }. */
    addQuote(message) { attachments.push(message); drawChips(); changed(); input.focus(); },
    addImage(image) { attachments.push(image); drawChips(); changed(); },
    insert(text) {
      const before = input.value.slice(0, input.selectionStart);
      if (seen !== null) present(false);
      input.setRangeText((before && !before.endsWith('\n') ? '\n' : '') + text, input.selectionStart, input.selectionEnd, 'end');
      input.focus();
      update();
    },
    /** Writes `/` or `@` and then shows its suggestions. */
    start(mark) {
      input.focus();
      if (mark === '/') input.value = '/';
      else input.setRangeText(/(^|\s)$/.test(input.value.slice(0, input.selectionStart)) ? '@' : ' @', input.selectionStart, input.selectionEnd, 'end');
      update();
      suggest();
    },
    isEmpty: () => !input.value.trim() && !attachments.length,
    /** The message as ACP blocks. */
    async read() {
      const typed = input.value.trim(), taken = attachments.filter((a) => !a.quote);
      // Quotes come last, so that commands and the session's title still start with the user's own words.
      const text = [typed, ...attachments.filter((a) => a.quote).map((a) => a.quote)].filter(Boolean).join('\n\n');
      const known = typed.includes('@') ? await listAll() : [];
      const link = (path, name) => ({ type: 'resource_link', name, uri: fileUri(inward(folder(), path)) });
      return {
        text, images: taken.filter((a) => a.data), files: taken.filter((a) => a.path).map((a) => a.name),
        blocks: [
          ...(text ? [{ type: 'text', text }] : []),
          ...taken.map((a) => (a.data ? { type: 'image', mimeType: a.mimeType, data: a.data } : link(a.path, a.name))),
          ...mentions(typed, known).map((path) => link(/^[a-z]:\//i.test(path) ? path : `${folder()}/${path}`, path)),
        ],
      };
    },
    /** What is written now, to put it aside. */
    draft: () => ({ text: input.value, attachments: [...attachments] }),
    restore(draft) { if (seen !== null) present(false); input.value = draft.text; attachments = [...draft.attachments]; drawChips(); hide(); update(); input.focus(); input.setSelectionRange(input.value.length, input.value.length); },
    clear() { input.value = ''; attachments = []; drawChips(); hide(); update(); },
  };
}
