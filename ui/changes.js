// Panel perubahan git: diff, komentar per baris untuk agent, commit, push, dan pull request.
import { el, diffView } from './render.js';
import { icon } from './icons.js';
import { langOf } from './highlight.js';
import { form } from './ui.js';

const { invoke } = window.__TAURI__.core;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Pesan untuk agent dari komentar di baris diff. */
export function reviewText(comments) {
  return `Please address these review comments on the uncommitted changes:\n\n${comments.map((c, i) => `${i + 1}. \`${c.path}\` line ${c.line}${c.kind === 'del' ? ' (removed line)' : ''}: \`${c.code.trim().slice(0, 160)}\`\n   ${c.text.replace(/\n/g, '\n   ')}`).join('\n')}`;
}

/** Hasil pemeriksaan PR dalam satu baris. */
export function checkText(checks) {
  const count = (r) => checks.filter((c) => c.result === r).length, parts = [['failed', 'failed'], ['running', 'running'], ['passed', 'passed']].flatMap(([r, word]) => (count(r) ? [`${count(r)} ${word}`] : []));
  return parts.length ? `Checks: ${parts.join(', ')}` : 'No checks';
}

export function changesPanel({ panel, visible, folder, title, agent, busy, send, guard, open: openUrl, found: report }) {
  const open = new Set(), comments = new Map(), pulls = new Map();
  let timer = null, watch = null, turn = 0, writing = false, late = false, state = null;
  const mine = () => { const k = folder()?.toLowerCase(); if (!comments.has(k)) comments.set(k, []); return comments.get(k); };

  async function refresh() {
    const cwd = folder(), now = ++turn;
    if (!cwd) return;
    let found = null, failure = null;
    try { found = await invoke('changes', { cwd }); } catch (error) { failure = String(error); }
    if (now !== turn || cwd !== folder()) return;
    report(found);
    // Komentar yang sedang ditulis tidak boleh hilang karena agent mengubah file.
    if (writing) { late = true; return; }
    if (!visible()) return;
    state = found ? await invoke('git_state', { cwd }).catch(() => null) : null;
    const top = panel.scrollTop;
    const rows = found ? await Promise.all(found.files.map((f) => row(found.root, f))) : [];
    if (now !== turn) return;
    const empty = failure ?? (found ? 'No uncommitted changes.' : 'This folder is not a git repository.');
    panel.replaceChildren(
      el('div', { className: 'panel-title' }, el('strong', { textContent: found?.branch ? `Changes on ${found.branch}` : 'Changes' })),
      ...(found ? [actions(cwd, found), pull(cwd)] : []),
      ...(rows.length ? rows : [el('p', { className: 'note', textContent: empty })]), bar);
    drawBar();
    panel.scrollTop = top;
    if (found) lookUp(cwd);
  }

  // ---- Commit, push, dan PR ----

  function actions(cwd, found) {
    const button = (text, title, onclick, primary) => el('button', { type: 'button', textContent: text, title, className: primary ? 'primary' : '', onclick });
    const ahead = state?.ahead ?? 0, list = [];
    if (found.files.length) list.push(button('Commit…', 'Save these changes to git', () => commit(cwd, found), true));
    if (state?.remote && state.commits && state.branch && (!state.upstream || ahead)) list.push(button(state.upstream ? `Push ${plural(ahead, 'commit')}` : 'Push branch', 'Upload your commits to the server', () => work(() => invoke('git_push', { cwd }))));
    if (state?.remote && state.upstream && state.branch !== state.base && !ahead && pulls.get(cwd.toLowerCase())?.pr === null) list.push(button('Create pull request…', 'Open a pull request on GitHub', () => create(cwd, found)));
    return el('div', { className: 'git-actions' }, ...list, ...(state?.behind ? [el('small', { textContent: `${plural(state.behind, 'commit')} behind the server` })] : []));
  }

  /** Menonaktifkan tombol selama git bekerja, lalu menggambar ulang. */
  function work(run) {
    return guard(async () => {
      for (const b of panel.querySelectorAll('.git-actions button')) b.disabled = true;
      try { await run(); } finally { await refresh(); }
    });
  }

  async function commit(cwd, found) {
    if (busy()) return guard(() => { throw `Wait until ${agent()} is done, so the files do not change while you commit.`; });
    const message = el('textarea', { rows: 4, ariaLabel: 'Commit message', placeholder: 'What did you change?', value: title() });
    const boxes = found.files.map((f) => { const box = el('input', { type: 'checkbox', checked: true }); return { f, box, node: el('label', { title: f.path }, box, el('span', { className: `kind ${f.kind}`, textContent: f.kind }), f.path) }; });
    const onBase = state?.remote && state.branch === state.base, branch = el('input', { ariaLabel: 'New branch', placeholder: onBase ? `Leave empty to commit to ${state.branch}` : `Leave empty to stay on ${state?.branch ?? 'this branch'}` });
    const push = el('input', { type: 'checkbox', checked: false });
    const ok = await form('Commit changes', [message, el('div', { className: 'pick-files' }, ...boxes.map((b) => b.node)), el('label', { className: 'field' }, 'New branch', branch), ...(state?.remote ? [el('label', {}, push, 'Push after committing')] : [])], 'Commit');
    if (!ok) return;
    const files = boxes.filter((b) => b.box.checked).flatMap(({ f }) => (f.old ? [f.old, f.path] : [f.path]));
    await work(async () => {
      await invoke('git_commit', { root: found.root, message: message.value, files, branch: branch.value || null });
      if (push.checked) await invoke('git_push', { cwd });
    });
  }

  async function create(cwd, found) {
    const name = el('input', { ariaLabel: 'Title', value: title() }), body = el('textarea', { rows: 6, ariaLabel: 'Description', placeholder: 'What does this change, and why?' }), draft = el('input', { type: 'checkbox' });
    const ok = await form('Create pull request', [el('p', { textContent: `${found.branch} → ${state.base}. People with access to this repository can see it.` }), name, body, el('label', {}, draft, 'Draft')], 'Create');
    if (ok) await work(async () => { await invoke('pr_create', { cwd, title: name.value, body: body.value, draft: draft.checked }); pulls.delete(cwd.toLowerCase()); });
  }

  /** Baris pull request; diisi belakangan karena `gh` bertanya ke server. */
  function pull(cwd) {
    const pr = pulls.get(cwd.toLowerCase())?.pr;
    if (!pr) return '';
    const failed = pr.checks.filter((c) => c.result === 'failed'), stateName = pr.state === 'OPEN' ? (pr.isDraft ? 'Draft' : 'Open') : pr.state[0] + pr.state.slice(1).toLowerCase();
    return el('div', { className: 'pull' }, el('div', {}, el('a', { href: pr.url, title: 'Open on GitHub', textContent: `#${pr.number} ${pr.title}` }), el('small', { textContent: stateName })),
      el('div', {}, el('small', { className: failed.length ? 'bad' : '', title: pr.checks.map((c) => `${c.name}: ${c.result}`).join('\n'), textContent: checkText(pr.checks) }), el('span', { className: 'space' }),
        ...(failed.length ? [el('button', { type: 'button', textContent: `Fix with ${agent()}`, onclick: () => send(`These checks failed on pull request #${pr.number} (${pr.url}):\n${failed.map((c) => `- ${c.name}${c.url ? `: ${c.url}` : ''}`).join('\n')}\n\nFind the cause and fix it. You can read the logs with \`gh run view --log-failed\`. Do not push; I will review the changes first.`) })] : [])));
  }

  async function lookUp(cwd) {
    const key = cwd.toLowerCase(), old = pulls.get(key);
    clearTimeout(watch);
    if (!state?.remote || !state.upstream || state.branch === state.base) { pulls.delete(key); return; }
    if (old && old.branch === state.branch && Date.now() - old.at < 25_000) return again(cwd, old.pr);
    const branch = state.branch, pr = await invoke('pr_view', { cwd }).catch(() => undefined);
    // Tanpa `gh`, atau bukan GitHub: panelnya tetap berguna tanpa bagian ini.
    if (pr === undefined) return;
    pulls.set(key, { branch, pr, at: Date.now() });
    if (cwd === folder() && JSON.stringify(old?.branch === branch ? old.pr : undefined) !== JSON.stringify(pr)) return refresh();
    again(cwd, pr);
  }
  /** Selama pemeriksaannya berjalan dan panelnya terlihat, statusnya diperbarui sendiri. */
  function again(cwd, pr) { if (pr?.checks.some((c) => c.result === 'running')) watch = setTimeout(() => { if (visible() && cwd === folder()) lookUp(cwd); }, 30_000); }

  // ---- Komentar ----

  const bar = el('div', { className: 'review-bar', hidden: true });
  function drawBar() {
    const list = mine();
    bar.hidden = !list.length;
    bar.replaceChildren(el('span', { textContent: plural(list.length, 'comment') }), el('span', { className: 'space' }),
      el('button', { type: 'button', textContent: 'Discard', onclick: () => { list.length = 0; drawBar(); refresh(); } }),
      el('button', { type: 'button', className: 'primary', textContent: `Send to ${agent()}`, onclick: () => { const text = reviewText(list); list.length = 0; drawBar(); send(text); refresh(); } }));
  }

  function comment(path, line, after, old = null) {
    if (writing) return;
    writing = true;
    const field = el('textarea', { rows: 2, ariaLabel: `Comment on line ${line.at}`, placeholder: `Tell ${agent()} what to change here`, value: old?.text ?? '' });
    const done = (keep) => {
      const text = field.value.trim(), list = mine();
      writing = false;
      box.remove();
      if (keep) { if (old) list.splice(list.indexOf(old), 1); if (text) list.push({ path, line: line.at, kind: line.kind, code: line.text, text }); }
      if (keep || late) { late = false; refresh(); }
    };
    const box = el('div', { className: 'comment-box' }, field, el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(false) }), el('button', { type: 'button', className: 'primary', textContent: old ? 'Save' : 'Comment', onclick: () => done(true) })));
    field.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); done(true); } };
    after.after(box);
    field.focus();
  }

  function diff(path, versions) {
    const view = diffView(versions.before, versions.after, (line, node) => {
      const add = el('button', { type: 'button', className: 'add-comment', title: 'Comment on this line', ariaLabel: `Comment on line ${line.at}`, onclick: () => comment(path, line, node) }, icon('plus'));
      node.prepend(add);
      const here = mine().filter((c) => c.path === path && c.line === line.at && c.kind === line.kind);
      return here.map((c) => el('button', { type: 'button', className: 'line-comment', title: 'Edit this comment', textContent: c.text, onclick: (e) => comment(path, line, e.currentTarget, c) }));
    }, langOf(path));
    return view;
  }

  async function row(root, file) {
    const body = el('div'), node = el('details', { className: 'change' },
      el('summary', { title: file.old ? `${file.old} → ${file.path}` : file.path }, el('span', { className: `kind ${file.kind}`, textContent: file.kind }), file.path), body);
    const fill = async () => {
      try {
        const versions = await invoke('file_versions', { root, path: file.path, old: file.old });
        body.replaceChildren(versions ? diff(file.path, versions) : el('p', { className: 'note', textContent: 'Binary file, or too large to show.' }));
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
