// The right panel: the environment, connectors, outputs and background commands of this session.
import { label } from './saving.js';
import { el } from './render.js';
import { placeOf } from './place.js';
import { icon } from './icons.js';
import { folderName } from './sidebar.js';
import { agentOf } from './agents.js';
import { category, elapsed } from './summary.js';
import { ended, failed } from './tasks.js';

const { invoke } = window.__TAURI__.core;
const FEW = 5, LATEST = 50;
const CODE = /\.(m?[jt]sx?|py|rs|c|h|cc|cpp|hpp|cs|go|java|kt|rb|php|lua|luau|sh|ps1|bat|cmd|html?|css|scss|vue|svelte|sql|swift|json|toml|ya?ml)$/i;

export const TASK_ICON = { agent: 'agent', command: 'terminal', wait: 'clock' };
const codeMapLabel = ({ on, status }) => (!on ? 'Off' : { ready: 'On', downloading: 'Downloading…', failed: 'Failed' }[status] ?? 'Off');

export function environment({ node, listConnectors, addFolder, removeFolder, guard, openChanges, openConnectors, openFile, saved, save, handOff, kill, openTask, codeMap, mapSaved, openSettings, plan, openUsage, waits, shares }) {
  let shown = '', connectors = null, git = null, last = null;
  const instructions = new Map(), counts = new Map(), signIn = new Set(), expanded = { files: false, done: false };

  const row = (name, label, { hint, action, run, title, disabled, file } = {}) => {
    const r = el(run && !action ? 'button' : 'div', { className: 'row', title: title ?? '' }, icon(name), el('span', { className: 'label', textContent: label }));
    if (run && !action) r.onclick = run;
    if (file) r.dataset.file = file;
    if (hint) r.append(el('small', { textContent: hint }));
    if (action) r.append(el('button', { className: 'action', textContent: action, disabled: Boolean(disabled), onclick: run }));
    return r;
  };
  const task = (s, t, hint) => {
    const r = row(TASK_ICON[t.kind], '', { hint });
    r.querySelector('.label').replaceWith(el('button', { className: 'label', textContent: t.command, title: `Show output of ${t.command}`, onclick: () => openTask(s, t) }));
    return r;
  };
  const more = (which) => el('button', { className: 'more', textContent: expanded[which] ? 'Show less' : 'Show more', onclick: () => { expanded[which] = !expanded[which]; draw(last); } });

  async function loadConnectors() {
    connectors = await listConnectors().catch(() => null);
  }

  /** Files the agent created or changed in this session, newest first. */
  function outputs(s) {
    // What is no longer drawn still counts.
    const files = new Set(s.outputs ?? []);
    const views = [...s.agents.values()].map((a) => a.view);
    for (const { data } of [s, ...views].flatMap((v) => [...v.tools.values()])) {
      if (data.status !== 'completed' || !['created', 'edited'].includes(category(data))) continue;
      const path = data.content?.find((c) => c.type === 'diff')?.path ?? data.locations?.[0]?.path;
      if (path) { files.delete(path); files.add(path); }
    }
    return [...files].reverse();
  }

  function draw(s) {
    last = s;
    if (node.hidden || !s) return;
    const agent = agentOf(s), notes = `${agent.id}|${s.cwd}`;
    if (!instructions.has(notes)) {
      instructions.set(notes, false);
      invoke('has_instructions', { cwd: s.cwd, agent: agent.id }).then((yes) => { instructions.set(notes, yes); draw(last); });
    }
    const share = shares(s);
    if (share && !counts.has(s.cwd)) {
      counts.set(s.cwd, 0);
      invoke('shared_notes', { cwd: s.cwd }).then((list) => { counts.set(s.cwd, list.length); draw(last); }).catch(() => {});
    }
    const files = outputs(s), shared = share ? counts.get(s.cwd) : null, has = instructions.get(notes), changed = git?.files.length, isSaved = saved(s);
    const tasks = [...s.agents.values(), ...s.tasks.values(), ...waits(s)], running = tasks.filter((t) => t.end === null), done = ended(tasks), bad = done.filter(failed);
    const waiting = connectors?.filter((c) => c.enabled && signIn.has(c.name)).length ?? 0;
    const key = JSON.stringify([s.id, s.cwd, s.branch, s.ready, s.empty, s.busy, files, has, shared, connectors, waiting, git?.branch, changed, git?.added, git?.removed, isSaved, tasks.map((t) => ({ ...t, view: 0 })), s.folders, expanded, codeMap(), mapSaved(s), plan(s).limits]);
    if (key === shown) return;
    shown = key;
    const parent = s.cwd.replace(/[\\/][^\\/]*$/, '');
    const local = row(placeOf(s.cwd) ? 'monitor' : 'laptop', [placeOf(s.cwd)?.name, s.branch ? 'Worktree' : placeOf(s.cwd) ? '' : 'Local'].filter(Boolean).join(' · '), { action: isSaved ? 'Saved' : 'Save', disabled: isSaved || !s.ready, run: () => { save(s); draw(last); } });
    local.title = 'Use this mode, model and effort for new sessions in this folder';
    local.classList.add('saveable');
    const parts = [
      el('h2', { textContent: 'Environment' }), local,
      row('folder', folderName(s.cwd), { hint: `· ${parent}`, title: s.cwd, run: placeOf(s.cwd)?.kind === 'ssh' ? undefined : () => guard(() => invoke('reveal', { path: s.cwd })) }),
      ...s.folders.map((path) => row('folder', folderName(path), { title: path, action: 'Remove', disabled: s.busy, run: () => removeFolder(s, path) })),
      row('plus', 'Add folder', { title: `Let ${agentOf(s).name} work in another folder too`, ...(s.busy || !s.ready ? {} : { run: () => addFolder(s) }) }),
      ...(git ? [row('branch', git.branch || 'Detached', { hint: changed ? `${changed} changed` : 'No changes', run: openChanges })] : []),
      row('note', 'Instructions', { action: has ? 'Open' : 'Add', title: `${agent.instructions} in this folder`, run: () => guard(async () => { const own = await invoke('open_instructions', { cwd: s.cwd, agent: agent.id }); openFile(own, null, true); instructions.delete(notes); draw(last); }) }),
      row('memory', 'Memory', { title: `Notes ${agent.name} reads in every project (global ${agent.instructions})`, run: () => guard(() => invoke('open_memory', { agent: agent.id })) }),
      ...(shared ? [row('pencil', 'Shared notes', { action: String(shared), title: 'What Devin and Claude wrote down about this project for each other. Opens the file', run: () => guard(() => invoke('open_shared_notes', { cwd: s.cwd })) })] : []),
      ...(!agent.extras ? [] : [row('monitor', 'Remote Control', { action: 'Hand off', disabled: s.empty || s.busy, title: 'Move this task to Devin Cloud, where you can follow it from any browser', run: () => handOff(s) })]),
      row('chart', 'Plan usage', { ...(plan(s).limits.length ? { action: `${Math.max(...plan(s).limits.map((x) => x.percent))}%`, title: plan(s).limits.map((x) => `${x.name}: ${x.percent}% used, ${x.reset}`).join('\n') } : { action: 'Open', title: `How much of your ${agent.name} plan is used` }), run: openUsage }),
      row('map', 'Code map', { ...(codeMapLabel(codeMap()) === 'On' ? label(mapSaved(s)) : { action: codeMapLabel(codeMap()), title: 'Helps agents find their way in large projects. They use it when it is worth it' }), run: openSettings }),
      el('hr'),
      el('button', { className: 'heading', onclick: openConnectors }, 'Connectors', icon('right'), el('small', { className: waiting ? 'warn' : '', textContent: waiting ? `${waiting} to reconnect` : connectors ? `${connectors.filter((c) => c.enabled).length} on` : '' })),
    ];
    if (files.length) {
      parts.push(el('hr'), el('h2', { textContent: 'Outputs' }),
        ...(expanded.files ? files : files.slice(0, FEW)).map((path) => row(CODE.test(path) ? 'code' : /\.(md|txt)$/i.test(path) ? 'note' : 'file', folderName(path), { title: path, file: path, run: () => openFile(path) })),
        ...(files.length > FEW ? [more('files')] : []));
    }
    if (changed) {
      const r = el('div', { className: 'row' }, icon('diff'), el('button', { className: 'lines', title: 'Open the uncommitted changes', onclick: openChanges }, el('span', { className: 'plus', textContent: `+${git.added}` }), ' ', el('span', { className: 'minus', textContent: `−${git.removed}` })), el('button', { className: 'action', textContent: 'Commit or PR', title: 'Commit, push, and open a pull request in the Changes panel', onclick: openChanges }));
      parts.push(el('hr'), el('h2', { textContent: 'Changes' }), r);
    }
    if (tasks.length) {
      parts.push(el('hr'), el('h2', { textContent: 'Background tasks' }), ...running.map((t) => {
        const r = task(s, t);
        const stop = el('button', { className: 'stop', disabled: t.stopping, title: t.stopping ? 'Stopping…' : 'Stop', ariaLabel: `Stop ${t.command}`, onclick: () => kill(s, t) }, el('i'));
        r.append(el('small', { className: 'time', textContent: elapsed(Date.now() - t.start) }), stop);
        r.querySelector('.time').dataset.start = t.start;
        return r;
      }));
      const open = (which) => () => { expanded.done = expanded.done === which ? false : which; draw(last); };
      if (done.length) {
        const r = el('div', { className: 'row' }, icon('stack'), el('button', { className: 'label', textContent: `${done.length} finished`, ariaExpanded: String(expanded.done === 'all'), onclick: open('all') }));
        if (bad.length) r.append(el('button', { className: 'failed', textContent: `${bad.length} failed`, title: 'Show only those that failed', ariaExpanded: String(expanded.done === 'failed'), onclick: open('failed') }));
        parts.push(r);
      }
      const list = { all: done, failed: bad }[expanded.done] ?? [];
      parts.push(...list.slice(0, LATEST).map((t) => { const r = task(s, t, t.code ? `exit ${t.code}` : elapsed(t.end - t.start)); r.classList.add('done'); r.classList.toggle('bad', failed(t)); return r; }));
      if (list.length > LATEST) parts.push(el('button', { className: 'more', textContent: `Show all ${done.length}`, onclick: () => openTask(s, null) }));
    }
    const top = node.scrollTop;
    node.replaceChildren(...parts);
    node.scrollTop = top;
  }

  setInterval(() => { for (const t of node.querySelectorAll('[data-start]')) t.textContent = elapsed(Date.now() - t.dataset.start); }, 1000);

  return {
    draw, loadConnectors, signIn, recount() { counts.clear(); }, setGit(found) { git = found; },
    needsSignIn(name, needed) { if (needed) signIn.add(name); else signIn.delete(name); draw(last); },
  };
}
