// The git changes panel: diffs, comments per line for the agent, commit, push, and pull requests.
import { el } from './render.js';
import { diffTable } from './diff.js';
import { icon } from './icons.js';
import { langOf } from './highlight.js';
import { form, menu, clipboard } from './ui.js';
import { folderName } from './sidebar.js';
import { anchor, inline, numbered } from './review.js';

const { invoke } = window.__TAURI__.core;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The message for the agent made from comments on diff lines. */
export function reviewText(comments) {
  return `Please address these review comments on the uncommitted changes:\n\n${comments.map((c, i) => `${i + 1}. \`${c.path}\` line ${c.line}${c.kind === 'del' ? ' (removed line)' : ''}: \`${c.code.trim().slice(0, 160)}\`\n   ${c.text.replace(/\n/g, '\n   ')}`).join('\n')}`;
}

/** The results of a pull request's checks in one line. */
export function checkText(checks) {
  const count = (r) => checks.filter((c) => c.result === r).length, parts = [['failed', 'failed'], ['running', 'running'], ['passed', 'passed']].flatMap(([r, word]) => (count(r) ? [`${count(r)} ${word}`] : []));
  return parts.length ? `Checks: ${parts.join(', ')}` : 'No checks';
}

export function changesPanel({ panel, visible, folder, title, agent, busy, send, guard, openFile, mention, found: report, review = () => null, reviewers = [], startReview, findingActions, pullMenu, fixing = () => false, created }) {
  const opened = new Set(), shut = new Set(), seen = new Map(), drawn = new Map(), comments = new Map(), pulls = new Map();
  let wanted = null, timer = null, watch = null, turn = 0, writing = false, late = false, state = null;
  const mine = () => { const k = folder()?.toLowerCase(); if (!comments.has(k)) comments.set(k, []); return comments.get(k); };

  async function refresh() {
    const cwd = folder(), now = ++turn;
    if (!cwd) return;
    let found = null, failure = null;
    try { found = await invoke('changes', { cwd }); } catch (error) { failure = String(error); }
    if (now !== turn || cwd !== folder()) return;
    report(found);
    // A comment being written must not be lost because the agent changes a file.
    if (writing) { late = true; return; }
    if (!visible()) return;
    state = found ? await invoke('git_state', { cwd }).catch(() => null) : null;
    const top = panel.scrollTop;
    let view = null;
    const side = kept();
    if (found) try { view = await invoke('compare', { cwd, base: side.kind === 'base' ? side.name : null, commit: side.kind === 'commit' ? side.name : null }); } catch (error) { failure = String(error); }
    if (now !== turn) return;
    const rows = (view?.files ?? []).map((f, i) => row(view, f, i));
    // Waits briefly so the panel does not flash empty, but one slow file does not hold up the others.
    await Promise.race([Promise.all(rows.map((x) => x.ready)), new Promise((done) => setTimeout(done, 400))]);
    // Another session may be opening by now, and it draws this panel itself.
    if (now !== turn || folder() !== cwd) return;
    const empty = failure ?? (found ? (side.kind === 'work' ? 'No uncommitted changes.' : 'Nothing is different.') : 'This folder is not a git repository.');
    const jump = el('button', { type: 'button', className: 'tool-button', title: 'Files', ariaLabel: 'Files', disabled: rows.length < 2 }, icon('list')), sum = (key) => (view?.files ?? []).reduce((n, f) => n + (f[key] ?? 0), 0);
    jump.onclick = () => menu(jump, rows.map(({ node }) => ({ label: node.dataset.path, run: () => { node.open = true; node.scrollIntoView({ block: 'start' }); } })));
    panel.replaceChildren(
      el('div', { className: 'panel-title' }, ...(found ? [picker(found.branch), el('span', { className: 'space' }), ...(rows.length ? [el('small', { textContent: plural(rows.length, 'file') }), el('span', { className: 'plus', textContent: `+${sum('added')}` }), el('span', { className: 'minus', textContent: `−${sum('removed')}` })] : []), jump] : [el('strong', { textContent: 'Changes' })])),
      ...(found ? [actions(cwd, found), pull(cwd)] : []),
      ...(rows.length ? rows.map((x) => x.node) : [el('p', { className: 'note', textContent: empty })]), bar);
    drawBar();
    panel.scrollTop = top;
    if (wanted) go();
    if (found) lookUp(cwd);
  }

  // ---- Commit, push and pull requests ----

  function actions(cwd, found) {
    const button = (text, title, onclick, primary) => el('button', { type: 'button', textContent: text, title, className: primary ? 'primary' : '', onclick });
    const ahead = state?.ahead ?? 0, list = [];
    if (found.files.length) list.push(button('Commit…', 'Save these changes to git', () => commit(cwd, found), true));
    if (state?.remote && state.commits && state.branch && (!state.upstream || ahead)) list.push(button(state.upstream ? `Push ${plural(ahead, 'commit')}` : 'Push branch', 'Upload your commits to the server', () => work(() => invoke('git_push', { cwd }))));
    if (state?.remote && state.upstream && state.branch !== state.base && !ahead && pulls.get(cwd.toLowerCase())?.pr === null) list.push(button('Create pull request…', 'Open a pull request on GitHub', () => create(cwd, found)));
    if (startReview) { const b = button('Review', 'Have an agent look for problems in these changes', () => menu(b, reviewers().map((a) => ({ label: `Review with ${a.name}`, detail: a.now ? 'Starts fresh, without this conversation' : 'A second pair of eyes, with its own quota', run: () => startReview(a.id) })))); b.append(icon('down')); list.push(b); }
    return el('div', { className: 'git-actions' }, ...list, ...(state?.behind ? [el('small', { textContent: `${plural(state.behind, 'commit')} behind the server` })] : []));
  }

  /** Disables the buttons while git works, then draws again. */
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
    if (ok) await work(async () => { created?.(await invoke('pr_create', { cwd, title: name.value, body: body.value, draft: draft.checked })); pulls.delete(cwd.toLowerCase()); });
  }

  function options(cwd, pr) {
    const b = el('button', { type: 'button', className: 'tool-button', title: 'Pull request options', ariaLabel: 'Pull request options' }, icon('more'));
    b.onclick = () => menu(b, pullMenu(pr, () => { pulls.delete(cwd.toLowerCase()); return refresh(); }));
    return b;
  }

  /** The pull request line; filled in later, because `gh` asks the server. */
  function pull(cwd) {
    const pr = pulls.get(cwd.toLowerCase())?.pr;
    if (!pr) return '';
    const failed = pr.checks.filter((c) => c.result === 'failed'), stateName = pr.state === 'OPEN' ? (pr.isDraft ? 'Draft' : 'Open') : pr.state[0] + pr.state.slice(1).toLowerCase();
    return el('div', { className: 'pull' }, el('div', {}, el('a', { href: pr.url, title: 'Open on GitHub', textContent: `#${pr.number} ${pr.title}` }), el('small', { textContent: [stateName, ...(fixing(pr) ? ['Auto-fix on'] : []), ...(pr.autoMerge ? ['Merges when ready'] : [])].join(' · ') }), el('span', { className: 'space' }), ...(pullMenu && pr.state === 'OPEN' ? [options(cwd, pr)] : [])),
      el('div', {}, el('small', { className: failed.length ? 'bad' : '', title: pr.checks.map((c) => `${c.name}: ${c.result}`).join('\n'), textContent: checkText(pr.checks) }), el('span', { className: 'space' }),
        ...(failed.length ? [el('button', { type: 'button', textContent: `Fix with ${agent()}`, onclick: () => send(`These checks failed on pull request #${pr.number} (${pr.url}):\n${failed.map((c) => `- ${c.name}${c.url ? `: ${c.url}` : ''}`).join('\n')}\n\nFind the cause and fix it. You can read the logs with \`gh run view --log-failed\`. Do not push; I will review the changes first.`) })] : [])));
  }

  async function lookUp(cwd) {
    const key = cwd.toLowerCase(), old = pulls.get(key);
    clearTimeout(watch);
    if (!state?.remote || !state.upstream || state.branch === state.base) { pulls.delete(key); return; }
    if (old && old.branch === state.branch && Date.now() - old.at < 25_000) return again(cwd, old.pr);
    const branch = state.branch, pr = await invoke('pr_view', { cwd }).catch(() => undefined);
    // Without `gh`, or not on GitHub: the panel is still useful without this part.
    if (pr === undefined) return;
    pulls.set(key, { branch, pr, at: Date.now() });
    if (cwd === folder() && JSON.stringify(old?.branch === branch ? old.pr : undefined) !== JSON.stringify(pr)) return refresh();
    again(cwd, pr);
  }
  /** While its checks run and the panel is visible, the status updates by itself. */
  function again(cwd, pr) { if (pr?.checks.some((c) => c.result === 'running')) watch = setTimeout(() => { if (visible() && cwd === folder()) lookUp(cwd); }, 30_000); }

  // ---- Comments ----

  let last = null;
  const bar = el('div', { className: 'review-bar', hidden: true });
  function drawBar() {
    const list = mine(), open = (review()?.list ?? []).filter((f) => f.state === 'open');
    bar.hidden = !list.length && !open.length;
    if (!list.length && open.length) {
      const move = (n) => el('button', { type: 'button', className: 'tool-button', title: n > 0 ? 'Next finding' : 'Previous finding', ariaLabel: n > 0 ? 'Next finding' : 'Previous finding', onclick: () => { const at = open.findIndex((f) => f.id === last); const f = open[at < 0 ? 0 : (at + n + open.length) % open.length]; last = f.id; walk(f); } }, icon(n > 0 ? 'down' : 'up'));
      bar.replaceChildren(el('span', { textContent: plural(open.length, 'finding') }), move(-1), move(1), el('span', { className: 'space' }), el('button', { type: 'button', className: 'primary', textContent: `Fix all with ${agent()}`, onclick: () => findingActions.fix(review(), open) }));
      return;
    }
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

  // ---- Code review ----

  /** The changes being compared, as a numbered diff to review. */
  async function patches() {
    const cwd = folder(), side = kept(), view = await invoke('compare', { cwd, base: side.kind === 'base' ? side.name : null, commit: side.kind === 'commit' ? side.name : null });
    const files = await Promise.all(view.files.map(async (f) => {
      const versions = await invoke('file_versions', { root: view.root, path: f.path, old: f.old, from: view.from, to: view.to }).catch(() => null);
      return { path: f.path, kind: f.kind, text: versions ? numbered(versions.before, versions.after) : null, lines: versions?.after.replace(/\r\n/g, '\n').split('\n') ?? [] };
    }));
    return files;
  }
  const findings = (path) => (review()?.list ?? []).filter((f) => f.path === path && f.state === 'open');
  /** Opens and scrolls to one finding. */
  function go() {
    const f = wanted, node = [...panel.querySelectorAll('details.change')].find((x) => x.dataset.path === f.path);
    wanted = null;
    if (!node) return;
    const at = () => { const spot = node.querySelector(`.finding[data-id="${f.id}"]`); if (spot) { spot.scrollIntoView({ block: 'center' }); spot.focus({ preventScroll: true }); } return spot; };
    if (at()) return;
    node.open = true;
    let tries = 0;
    const look = setInterval(() => { if (at() || ++tries > 20) clearInterval(look); }, 100);
  }
  function walk(f) { wanted = f; const key = [...drawn.keys()].find((k) => k.endsWith(`/${f.path}`)); if (key) { shut.delete(key); opened.add(key); } return refresh(); }

  // ---- Files and their diffs ----

  function table(path, versions) {
    const lines = versions.after.replace(/\r\n/g, '\n').split('\n'), spots = new Map(), placed = new Set();
    for (const f of findings(path)) { const at = anchor(f, lines); spots.set(at, [...(spots.get(at) ?? []), f]); }
    const show = (f) => { placed.add(f); const node = inline(review(), f, findingActions); node.dataset.id = f.id; return node; };
    const made = diffTable(versions.before, versions.after, langOf(path), (line, node) => {
      const at = line.now ?? line.old, spot = { ...line, at };
      node.append(el('button', { type: 'button', className: 'add-comment', title: 'Comment on this line', ariaLabel: `Comment on line ${at}`, onclick: () => comment(path, spot, node) }, icon('plus')));
      const here = mine().filter((c) => c.path === path && c.line === at && c.kind === line.kind);
      return [...here.map((c) => el('button', { type: 'button', className: 'line-comment', title: 'Edit this comment', textContent: c.text, onclick: (e) => comment(path, spot, e.currentTarget, c) })), ...(line.kind === 'del' ? [] : (spots.get(line.now) ?? []).map(show))];
    });
    // Findings whose line this diff does not show appear above it.
    made.prepend(...findings(path).filter((f) => !placed.has(f)).map(show));
    return made;
  }

  /** Opens by itself when it is not too large, unless the user closed it or already reviewed it. */
  const wide = (file, i) => i < 12 && file.kind !== 'deleted' && (file.added ?? 0) + (file.removed ?? 0) <= 600;

  function row(view, file, i) {
    const { root, from, to } = view, key = `${root}/${file.path}`, sign = JSON.stringify([from, to, file.stamp, file.kind, file.added, file.removed]), notes = () => JSON.stringify([mine().filter((c) => c.path === file.path), findings(file.path)]);
    const body = el('div', { className: 'change-body' }), parts = file.path.split('/'), done = seen.get(key) === sign, full = `${root}/${file.path}`.replaceAll('/', '\\');
    const act = (name, label, run) => el('button', { type: 'button', className: 'tool-button', title: label, ariaLabel: label, onclick: (e) => { e.preventDefault(); run(e.currentTarget); } }, icon(name));
    const check = el('button', { type: 'button', className: 'seen', title: done ? 'Reviewed. Click to undo' : 'Mark as reviewed', ariaLabel: `Reviewed ${file.path}`, ariaPressed: String(done), onclick: (e) => { e.preventDefault(); if (done) seen.delete(key); else { seen.set(key, sign); shut.add(key); opened.delete(key); } refresh(); } }, ...(done ? [icon('check')] : []));
    const more = act('more', 'More', () => menu(more, [
      { label: 'Copy path', run: () => clipboard().writeText(file.path) }, { label: 'Mention in chat', run: () => mention(file.path) }, ...(file.kind === 'deleted' ? [] : [{ label: 'Show in Explorer', run: () => guard(() => invoke('reveal', { path: full })) }])]));
    const node = el('details', { className: `change ${done ? 'done' : ''}` },
      el('summary', { title: file.old ? `${file.old} → ${file.path}` : file.path }, icon('right'), el('strong', { textContent: parts.at(-1) }), el('small', { className: 'dir', textContent: file.old ? `from ${file.old}` : parts.slice(0, -1).join('/') }), ...(file.kind === 'modified' ? [] : [el('span', { className: `kind ${file.kind}`, textContent: file.kind })]), el('span', { className: 'space' }),
        ...(file.added ? [el('span', { className: 'plus', textContent: `+${file.added}` })] : []), ...(file.removed ? [el('span', { className: 'minus', textContent: `−${file.removed}` })] : []), check, ...(file.kind === 'deleted' ? [] : [act('outward', 'Open file', () => openFile(full))]), more), body);
    // A diff with the same content is used again, so opened folds do not close every time the agent works.
    const fill = async () => {
      const same = `${sign}${notes()}`, old = drawn.get(key);
      if (old?.same === same) return body.replaceChildren(old.view);
      try {
        const versions = await invoke('file_versions', { root, path: file.path, old: file.old, from, to });
        const made = versions ? table(file.path, versions) : el('p', { className: 'note', textContent: 'Binary file, or too large to show.' });
        drawn.set(key, { same, view: made });
        body.replaceChildren(made);
      } catch (error) { body.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
    };
    const start = !shut.has(key) && !done && (opened.has(key) || wide(file, i));
    const ready = start ? fill() : null;
    node.open = start;
    node.ontoggle = () => { if (node.open) { shut.delete(key); opened.add(key); if (!body.firstChild) fill(); } else { opened.delete(key); shut.add(key); } };
    node.dataset.path = file.path;
    if (file.kind !== 'deleted') node.firstChild.dataset.file = full;
    return { node, ready };
  }

  // ---- What to compare with ----

  const versus = new Map(), kept = () => versus.get(folder()?.toLowerCase()) ?? { kind: 'work' };
  const choose = (next) => { versus.set(folder().toLowerCase(), next); drawn.clear(); panel.scrollTop = 0; return refresh(); };
  const bare = (name) => name.replace(/^origin\//, '');
  function picker(branch) {
    const now = kept(), words = now.kind === 'commit' ? ['commit', now.title] : [now.kind === 'base' ? bare(now.name) : branch || 'HEAD', 'working tree'];
    const b = el('button', { type: 'button', className: 'versus', title: 'Choose what to compare' }, el('small', { textContent: folderName(folder()) }), el('strong', { textContent: words[0] }), el('small', { textContent: now.kind === 'commit' ? '' : '→' }), el('strong', { textContent: words[1] }), icon('down'));
    b.onclick = () => guard(async () => {
      const { base, branches, commits } = await invoke('compare_choices', { cwd: folder() });
      menu(b, [
        ...(base ? [{ label: 'All changes', note: `vs ${bare(base)}`, checked: now.kind === 'base' && now.name === base, hint: 'Everything since this branch left it, committed or not', run: () => choose({ kind: 'base', name: base }) }] : []),
        { label: 'Uncommitted changes', checked: now.kind === 'work', run: () => choose({ kind: 'work' }) }, '-',
        ...(branches.length ? [{ label: 'Compare against', note: now.kind === 'base' ? now.name : '', sub: () => branches.map((name) => ({ label: name, checked: now.name === name, run: () => choose({ kind: 'base', name }) })) }] : []),
        ...(commits.length ? [{ label: 'Commits', note: String(commits.length), sub: () => commits.map((c) => ({ label: c.title, note: c.id.slice(0, 7), checked: now.name === c.id, run: () => choose({ kind: 'commit', name: c.id, title: c.title }) })) }] : [])]);
    });
    return b;
  }

  return { patches, walk(f) { last = f.id; return walk(f); }, refresh, soon() { clearTimeout(timer); timer = setTimeout(refresh, 400); } };
}
