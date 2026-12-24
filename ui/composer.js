// The message box: suggestions for `/` commands and `@` files, and attachments.
import { el } from './render.js';
import { trigger, rank, mention, mentions, fileUri } from './match.js';
import { inward } from './place.js';

const { invoke } = window.__TAURI__.core;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const MAX_IMAGE = 10_000_000;

export function composer({ input, menu, chips, folder, folders, commands, changed, submit, failed }) {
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
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); hide(); submit(e.ctrlKey); }
  });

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

  input.addEventListener('paste', async (e) => {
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
    clear() { input.value = ''; attachments = []; drawChips(); hide(); update(); },
  };
}
