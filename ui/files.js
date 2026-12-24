// Menu klik kanan untuk file, di mana pun namanya muncul: percakapan, Changes, Outputs, dan tab file.
import { el } from './render.js';
import { menu, clipboard } from './ui.js';

const { invoke } = window.__TAURI__?.core ?? {};
/** Tulisan yang bentuknya seperti nama file; benar tidaknya diperiksa belakangan. */
export const looksLikeFile = (text) => text.length < 300 && !/\n|:\/\//.test(text) && /[^\\/\s.:]\.[a-z0-9]{1,10}(:\d+(?:[:-]\d+)?)?$/i.test(text.trim());

/** File yang ditunjuk sebuah simpul: `data-file`, atau nama di dalam percakapan. */
export function fileAt(node) {
  const known = node.closest?.('[data-file]');
  if (known) return known.dataset.file;
  const code = node.closest?.('.log code, .log summary b, .side-chat code, .document code');
  return code && !code.closest('pre') && looksLikeFile(code.textContent) ? code.textContent.trim() : null;
}

export function fileMenu({ folder, open, mention, guard }) {
  let editors = null;
  return (doc) => doc.addEventListener('contextmenu', (e) => {
    const text = fileAt(e.target), cwd = folder();
    if (!text || !cwd || String(doc.getSelection())) return;
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    guard(async () => {
      const [found, list] = await Promise.all([invoke('find_file', { cwd, text }), editors ??= invoke('editors')]);
      if (!found) throw `“${text}” is not in this project any more.`;
      const { path, line } = found, home = `${cwd.replace(/[\\/]+$/, '')}\\`, short = path.toLowerCase().startsWith(home.toLowerCase()) ? path.slice(home.length) : path, copy = (value) => () => clipboard().writeText(value);
      // Menunya menempel pada titik yang diklik.
      const anchor = el('span', { className: 'point' });
      Object.assign(anchor.style, { left: `${x}px`, top: `${y}px` });
      doc.body.append(anchor);
      const box = menu(anchor, [
        { label: 'Open', icon: 'file', run: () => open(path) },
        ...list.map((x) => ({ label: `Open in ${x.name}`, icon: 'external', note: line ? `line ${line}` : '', run: () => guard(() => invoke('open_in_editor', { editor: x.id, path, line })) })),
        { label: 'Attach as context', icon: 'plus', run: () => mention(short.replaceAll('\\', '/')) }, '-',
        { label: 'Show in Explorer', icon: 'folder', run: () => guard(() => invoke('reveal', { path })) },
        { label: 'Copy', icon: 'copy', sub: () => [{ label: 'Absolute path', run: copy(path) }, { label: 'Relative path', run: copy(short) }, { label: 'File name', run: copy(path.split('\\').pop()) }] }]);
      box.addEventListener('toggle', (t) => { if (t.newState === 'closed') anchor.remove(); });
    });
  });
}
