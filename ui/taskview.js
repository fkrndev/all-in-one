// The "Background tasks" tab: a list of background commands and subagents, and the details of one of them.
import { el, markdown } from './render.js';
import { icon } from './icons.js';
import { elapsed } from './summary.js';
import { ended, failed } from './tasks.js';
import { TASK_ICON } from './environment.js';

export function taskView({ kill, waits }) {
  const node = el('div', { className: 'task-view' });
  let selected = null, shown = '', last = null;

  const state = (t) => (t.end === null ? (t.stopping ? 'Stopping…' : t.kind === 'wait' ? 'Waiting' : 'Running') : failed(t) ? 'Failed' : t.stopped ? 'Stopped' : 'Finished');
  const length = (t) => { const s = el('span', { textContent: elapsed((t.end ?? Date.now()) - t.start) }); if (t.end === null) s.dataset.start = t.start; return s; };
  const output = (s, t) => ((s.tools.get(t.call)?.data ?? s.kept?.get(t.call) ?? s.agents.get(t.owner)?.view?.tools.get(t.call)?.data)?.content ?? []).filter((c) => c.content?.type === 'text').map((c) => c.content.text).join('\n').replace(/^\n+|\n+$/g, '');
  const stop = (s, t) => el('button', { className: 'stop', title: 'Stop', ariaLabel: `Stop ${t.command}`, disabled: t.stopping, onclick: (e) => { e.stopPropagation(); kill(s, t); } }, el('i'));

  const head = (s, t, ...facts) => [
    el('div', { className: 'task-title' }, el('button', { className: 'tool-button', title: 'All tasks', ariaLabel: 'All tasks', onclick: () => { selected = null; draw(last); } }, icon('back')), el('span', { textContent: t.command.trim().split('\n')[0], title: t.command })),
    el('div', { className: 'task-state' }, el('span', { textContent: [state(t), ...facts.filter(Boolean)].join(' · ') }), el('span', { className: 'space' }), length(t), ...(t.end === null ? [stop(s, t)] : [])),
  ];

  /** The conversation module draws a subagent's steps into `view.log`, so here it only has to be put in place. */
  function drawAgent(s, t) {
    const top = node.scrollTop;
    node.replaceChildren(...head(s, t, t.profile, t.model), el('pre', { className: 'command', textContent: t.task }), t.view.log,
      ...(t.summary ? [el('h2', { textContent: 'Result' }), el('div', { className: 'agent' }, ...markdown(t.summary))] : []));
    node.scrollTop = top;
  }

  function draw(s) {
    last = s;
    if (!s || !node.isConnected) return;
    const tasks = [...s.agents.values(), ...s.tasks.values(), ...waits(s)], t = tasks.find((x) => x === selected);
    const text = t?.kind === 'command' ? output(s, t) : '';
    const key = JSON.stringify([s.id, t?.id, text, tasks.map((x) => ({ ...x, view: 0 }))]);
    if (key === shown) return;
    shown = key;
    if (!t) {
      const row = (x) => el('div', { className: `task ${state(x).toLowerCase()}` },
        el('button', { className: 'open', title: x.command, onclick: () => { selected = x; draw(last); } }, icon(TASK_ICON[x.kind]), el('span', { textContent: x.command }), el('small', {}, x.end === null ? '' : state(x) + ' · ', length(x))), ...(x.end === null ? [stop(s, x)] : []));
      const running = tasks.filter((x) => x.end === null), done = ended(tasks), bad = done.filter(failed).length;
      node.replaceChildren(...(tasks.length ? [] : [el('p', { className: 'note', textContent: 'Subagents, commands that keep running in the background, and what an agent is waiting for show up here.' })]),
        ...(running.length ? [el('h2', { textContent: 'Running' }), ...running.map(row)] : []), ...(done.length ? [el('h2', {}, 'Finished', ...(bad ? [el('span', { className: 'failed', textContent: `${bad} failed` })] : [])), ...done.map(row)] : []));
      return;
    }
    if (t.kind === 'agent') return drawAgent(s, t);
    if (t.kind === 'wait') return node.replaceChildren(...head(s, t), el('pre', { className: 'command', textContent: t.task }));
    const old = node.querySelector('.output'), follow = !old || old.dataset.call !== t.call || old.scrollHeight - old.scrollTop - old.clientHeight < 40, top = old?.scrollTop;
    const screen = el('pre', { className: 'output' }, text, ...(t.end === null ? [] : [`${text ? '\n\n' : ''}[${t.code === null ? 'ended' : `exited with code ${t.code}`}]`]));
    screen.dataset.call = t.call;
    const command = node.querySelector('.command')?.scrollTop ?? 0;
    node.replaceChildren(...head(s, t),
      el('pre', { className: 'command', textContent: `$ ${t.command}` }), screen);
    node.querySelector('.command').scrollTop = command;
    screen.scrollTop = follow ? screen.scrollHeight : top;
  }

  setInterval(() => { if (node.isConnected) for (const x of node.querySelectorAll('[data-start]')) x.textContent = elapsed(Date.now() - x.dataset.start); }, 1000);
  return { node, draw, select(t) { selected = t; shown = ''; draw(last); } };
}
