// Panel perubahan git yang belum di-commit.
import { el, diffView } from './render.js';

const { invoke } = window.__TAURI__.core;

export function changesPanel({ panel, visible, folder, found: report }) {
  const open = new Set();
  let timer = null, turn = 0;

  async function refresh() {
    const cwd = folder(), mine = ++turn;
    if (!cwd) return;
    let found = null, failure = null;
    try { found = await invoke('changes', { cwd }); } catch (error) { failure = String(error); }
    if (mine !== turn || cwd !== folder()) return;
    report(found);
    if (!visible()) return;
    const top = panel.scrollTop;
    const rows = found ? await Promise.all(found.files.map((f) => row(found.root, f))) : [];
    if (mine !== turn) return;
    const empty = failure ?? (found ? 'No uncommitted changes.' : 'This folder is not a git repository.');
    panel.replaceChildren(
      el('div', { className: 'panel-title' }, el('strong', { textContent: found?.branch ? `Changes on ${found.branch}` : 'Changes' })),
      ...(rows.length ? rows : [el('p', { className: 'note', textContent: empty })]));
    panel.scrollTop = top;
  }

  async function row(root, file) {
    const body = el('div'), node = el('details', { className: 'change' },
      el('summary', { title: file.old ? `${file.old} → ${file.path}` : file.path }, el('span', { className: `kind ${file.kind}`, textContent: file.kind }), file.path), body);
    const fill = async () => {
      try {
        const versions = await invoke('file_versions', { root, path: file.path, old: file.old });
        body.replaceChildren(versions ? diffView(versions.before, versions.after) : el('p', { className: 'note', textContent: 'Binary file, or too large to show.' }));
      } catch (error) { body.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
    };
    const key = `${root}/${file.path}`;
    if (open.has(key)) { await fill(); node.open = true; }
    let first = node.open;
    node.ontoggle = () => {
      if (first) { first = false; return; }
      if (node.open) { open.add(key); fill(); } else open.delete(key);
    };
    return node;
  }

  return { refresh, soon() { clearTimeout(timer); timer = setTimeout(refresh, 400); } };
}
