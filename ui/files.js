// The files named in the conversation, Changes, Outputs, and file tabs: a click opens them, a right click shows their menu.
import { menuAt, clipboard } from './ui.js';

const { invoke } = globalThis.window?.__TAURI__?.core ?? {};
/** Text that has the shape of a file name; whether it is one is checked later. */
export const looksLikeFile = (text) => text.length < 300 && !/\n|:\/\//.test(text) && /[^\\/\s.:]\.[a-z0-9]{1,10}(:\d+(?:[:-]\d+)?)?$/i.test(text.trim());

/** The file a Markdown link points to, with its line as `name:12`; `null` for web addresses and places within the page. */
export function linkedFile(href) {
  if (!href || /^#|^(?!file:)[a-z][a-z\d+.-]+:(?!\d)/i.test(href)) return null;
  let path = href.replace(/^file:\/+(?=[a-z]:)/i, '').replace(/^file:\/\//i, '');
  try { path = decodeURIComponent(path); } catch { /* A plain % in the name. */ }
  return path.replace(/#L?(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i, ':$1').replace(/^\/(?=[a-z]:)/i, '').replace(/^\.[\\/]/, '') || null;
}

/** The file a node points to: `data-file`, a link, or a name within the conversation. */
export function fileAt(node) {
  const known = node.closest?.('[data-file]');
  if (known) return known.dataset.file;
  const link = node.closest?.('a');
  if (link) return linkedFile(link.getAttribute('href'));
  const code = node.closest?.('.log code, .log summary b, .side-chat code, .document code');
  return code && !code.closest('pre, summary:has(code)') && looksLikeFile(code.textContent) ? code.textContent.trim() : null;
}

/** Programs and archives cannot be read in the panel, so Explorer shows where they are. */
const PACKED = /\.(exe|msi|msix|zip|7z|rar|gz|tar|dll|iso|apk|dmg)$/i;

/** `others(target)`: the menu for what is not a file, or nothing. `more(target)`: extra items for a file. */
export function fileMenu({ folder, open, mention, guard, others, more = () => [] }) {
  let editors = null;
  const find = (cwd, text) => invoke('find_file', { cwd, text });
  const show = ({ path, line }) => (PACKED.test(path) ? guard(() => invoke('reveal', { path })) : open(path, line));

  /** Follows a link to a file. */
  const follow = (text) => guard(async () => {
    const found = folder() && await find(folder(), text);
    if (!found) throw `“${text}” was not found in this project.`;
    show(found);
  });

  function attach(doc) {
    doc.addEventListener('contextmenu', (e) => {
      const text = fileAt(e.target), cwd = folder(), rest = others(e.target), extra = more(e.target);
      if (!(text && cwd) && !rest) return;
      if (String(doc.getSelection())) return;
      e.preventDefault();
      const { clientX: x, clientY: y } = e;
      guard(async () => {
        const [found, list] = text && cwd ? await Promise.all([find(cwd, text), editors ??= invoke('editors')]) : [];
        if (!found && rest) return menuAt(doc, x, y, rest);
        if (!found) throw `“${text}” is not in this project any more.`;
        const { path, line } = found, home = `${cwd.replace(/[\\/]+$/, '')}\\`, short = path.toLowerCase().startsWith(home.toLowerCase()) ? path.slice(home.length) : path, copy = (value) => () => clipboard().writeText(value);
        menuAt(doc, x, y, [
          { label: 'Open', icon: 'file', run: () => show(found) },
          ...list.map((x) => ({ label: `Open in ${x.name}`, icon: 'external', note: line ? `line ${line}` : '', run: () => guard(() => invoke('open_in_editor', { editor: x.id, path, line })) })),
          { label: 'Attach as context', icon: 'plus', run: () => mention(short.replaceAll('\\', '/')) }, ...extra, '-',
          { label: 'Show in Explorer', icon: 'folder', run: () => guard(() => invoke('reveal', { path })) },
          { label: 'Copy', icon: 'copy', sub: () => [{ label: 'Absolute path', run: copy(path) }, { label: 'Relative path', run: copy(short) }, { label: 'File name', run: copy(path.split('\\').pop()) }] }]);
      });
    });

    // File names in code look like links only once the file is known to exist.
    const nameAt = (node) => { const code = node.closest?.('code'); return code && !code.closest('a, pre, summary') && fileAt(code) ? code : null; };
    doc.addEventListener('pointerover', async (e) => {
      const code = nameAt(e.target), cwd = folder();
      if (!code || !cwd || code.asked === cwd) return;
      code.asked = cwd;
      code.classList.toggle('file-link', Boolean(await find(cwd, fileAt(code)).catch(() => null)));
    });
    doc.addEventListener('click', async (e) => {
      const code = nameAt(e.target);
      if (!code || !folder() || e.button || String(doc.getSelection())) return;
      const found = await find(folder(), fileAt(code)).catch(() => null);
      if (found) show(found);
    });
  }
  return { attach, follow };
}
