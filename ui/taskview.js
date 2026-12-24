// Tab "Background tasks": daftar tugas, dan rincian satu tugas.
import { el } from './render.js';
import { icon } from './icons.js';
import { elapsed } from './summary.js';

export function taskView({ kill }) {
  const node = el('div', { className: 'task-view' });
  let selected = null, shown = '', last = null;

  const state = (t) => (t.end === null ? (t.stopping ? 'Stopping…' : 'Running') : t.code ? 'Failed' : 'Finished');
  const length = (t) => { const s = el('span', { textContent: elapsed((t.end ?? Date.now()) - t.start) }); if (t.end === null) s.dataset.start = t.start; return s; };
  const output = (s, t) => (s.tools.get(t.call)?.data.content ?? []).filter((c) => c.content?.type === 'text').map((c) => c.content.text).join('\n').replace(/^\n+|\n+$/g, '');
  const stop = (s, t) => el('button', { className: 'stop', title: 'Stop', ariaLabel: `Stop ${t.command}`, disabled: t.stopping, onclick: (e) => { e.stopPropagation(); kill(s, t); } }, el('i'));

  function draw(s) {
    last = s;
    if (!s || !node.isConnected) return;
    const tasks = [...s.tasks.values()], t = tasks.find((x) => x === selected);
    const text = t ? output(s, t) : '';
    const key = JSON.stringify([s.id, t?.call, text, tasks]);
    if (key === shown) return;
    shown = key;
    if (!t) {
      const row = (x) => el('div', { className: `task ${state(x).toLowerCase()}` },
        el('button', { className: 'open', title: x.command, onclick: () => { selected = x; draw(last); } }, icon('terminal'), el('span', { textContent: x.command }), el('small', {}, x.end === null ? '' : state(x) + ' · ', length(x))), ...(x.end === null ? [stop(s, x)] : []));
      const running = tasks.filter((x) => x.end === null), done = tasks.filter((x) => x.end !== null).reverse();
      node.replaceChildren(...(tasks.length ? [] : [el('p', { className: 'note', textContent: 'Commands that keep running in the background show up here.' })]),
        ...(running.length ? [el('h2', { textContent: 'Running' }), ...running.map(row)] : []), ...(done.length ? [el('h2', { textContent: 'Finished' }), ...done.map(row)] : []));
      return;
    }
    const old = node.querySelector('.output'), follow = !old || old.dataset.call !== t.call || old.scrollHeight - old.scrollTop - old.clientHeight < 40, top = old?.scrollTop;
    const screen = el('pre', { className: 'output' }, text, ...(t.end === null ? [] : [`${text ? '\n\n' : ''}[${t.code === null ? 'ended' : `exited with code ${t.code}`}]`]));
    screen.dataset.call = t.call;
    const command = node.querySelector('.command')?.scrollTop ?? 0;
    node.replaceChildren(
      el('div', { className: 'task-title' }, el('button', { className: 'tool-button', title: 'All tasks', ariaLabel: 'All tasks', onclick: () => { selected = null; draw(last); } }, icon('back')), el('span', { textContent: t.command.trim().split('\n')[0], title: t.command })),
      el('div', { className: 'task-state' }, el('span', { textContent: state(t) }), el('span', { className: 'space' }), length(t), ...(t.end === null ? [stop(s, t)] : [])),
      el('pre', { className: 'command', textContent: `$ ${t.command}` }), screen);
    node.querySelector('.command').scrollTop = command;
    screen.scrollTop = follow ? screen.scrollHeight : top;
  }

  setInterval(() => { if (node.isConnected) for (const x of node.querySelectorAll('[data-start]')) x.textContent = elapsed(Date.now() - x.dataset.start); }, 1000);
  return { node, draw, select(t) { selected = t; shown = ''; draw(last); } };
}
