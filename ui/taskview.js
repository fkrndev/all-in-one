// The "Background tasks" tab: a list of background commands and subagents, and the details of one of them.
import { el, markdown } from './render.js';
import { icon } from './icons.js';
import { elapsed } from './summary.js';
import { ended, failed } from './tasks.js';
import { TASK_ICON } from './environment.js';

export function taskView({ kill, waits, post, nameOf }) {
  // The box stays in place while the rest is drawn anew, so that typing goes on.
  const field = el('textarea', { rows: 1, placeholder: 'Message this agent', ariaLabel: 'Message this agent' }), send = el('button', { type: 'submit', title: 'Send', ariaLabel: 'Send' }, icon('send'));
  const node = el('div', { className: 'task-page' }), body = el('div', { className: 'task-view' }), line = el('div', { className: 'outbox' }), foot = el('form', { className: 'message-agent', hidden: true }, line, el('div', { className: 'box' }, field, send)), drafts = new WeakMap();
  node.append(body, foot);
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
    const top = body.scrollTop, low = body.scrollHeight - top - body.clientHeight < 40;
    body.replaceChildren(...head(s, t, t.profile, t.model), el('pre', { className: 'command', textContent: t.task }), t.view.log,
      ...(t.summary && t.summary.trim() !== t.view.lastText?.trim() ? [el('h2', { textContent: 'Result' }), el('div', { className: 'agent' }, ...markdown(t.summary))] : []));
    body.scrollTop = low ? body.scrollHeight : top;
  }

  const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 160)}px`; send.disabled = !field.value.trim(); };
  function submit() {
    if (!last || !selected || !post.send(last, selected, field.value)) return;
    field.value = '';
    drafts.delete(selected);
    grow();
  }
  foot.onsubmit = (e) => { e.preventDefault(); submit(); };
  field.oninput = () => { drafts.set(selected, field.value); grow(); };
  field.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } };

  /** The box under a subagent, and what was written there that has not reached it yet. */
  function drawFoot(s, t) {
    const shown = Boolean(t) && post.can(s, t);
    if (shown && foot.dataset.of !== `${s.id} ${t.id}`) { foot.dataset.of = `${s.id} ${t.id}`; field.value = drafts.get(t) ?? ''; }
    foot.hidden = !shown;
    if (!shown) return;
    const why = { subagent: 'Sent as soon as it is done: a subagent of Devin cannot be interrupted', agent: `Sent as soon as ${nameOf(s)} is free` }[post.waits(s, t)] ?? 'Sending…';
    line.replaceChildren(...(t.outbox ?? []).map((m) => el('div', { className: m.state }, el('span', { textContent: m.text, title: m.text }),
      el('small', { textContent: { waiting: why, passing: `${nameOf(s)} is passing it on…`, failed: `${nameOf(s)} did not pass it on` }[m.state] }),
      ...(m.state === 'failed' ? [el('button', { type: 'button', textContent: 'Try again', onclick: () => post.again(s, t, m) })] : []),
      ...(m.state === 'passing' ? [] : [el('button', { type: 'button', className: 'tool-button', title: 'Remove', ariaLabel: 'Remove', onclick: () => post.drop(t, m) }, icon('close'))]))));
    grow();
  }

  function draw(s) {
    last = s;
    if (!s || !node.isConnected) return;
    drawFoot(s, selected?.kind === 'agent' && s.agents.get(selected.id) === selected ? selected : null);
    const tasks = [...s.agents.values(), ...s.tasks.values(), ...waits(s)], t = tasks.find((x) => x === selected);
    const text = t?.kind === 'command' ? output(s, t) : '';
    const key = JSON.stringify([s.id, t?.id, text, tasks.map((x) => ({ ...x, view: 0 }))]);
    if (key === shown) return;
    shown = key;
    if (!t) {
      const row = (x) => el('div', { className: `task ${state(x).toLowerCase()}` },
        el('button', { className: 'open', title: x.command, onclick: () => { selected = x; draw(last); } }, icon(TASK_ICON[x.kind]), el('span', { textContent: x.command }), el('small', {}, x.end === null ? '' : state(x) + ' · ', length(x))), ...(x.end === null ? [stop(s, x)] : []));
      const running = tasks.filter((x) => x.end === null), done = ended(tasks), bad = done.filter(failed).length;
      body.replaceChildren(...(tasks.length ? [] : [el('p', { className: 'note', textContent: 'Subagents, commands that keep running in the background, and what an agent is waiting for show up here.' })]),
        ...(running.length ? [el('h2', { textContent: 'Running' }), ...running.map(row)] : []), ...(done.length ? [el('h2', {}, 'Finished', ...(bad ? [el('span', { className: 'failed', textContent: `${bad} failed` })] : [])), ...done.map(row)] : []));
      return;
    }
    if (t.kind === 'agent') return drawAgent(s, t);
    if (t.kind === 'wait') return body.replaceChildren(...head(s, t), el('pre', { className: 'command', textContent: t.task }));
    const old = body.querySelector('.output'), follow = !old || old.dataset.call !== t.call || old.scrollHeight - old.scrollTop - old.clientHeight < 40, top = old?.scrollTop;
    const screen = el('pre', { className: 'output' }, text, ...(t.end === null ? [] : [`${text ? '\n\n' : ''}[${t.code === null ? 'ended' : `exited with code ${t.code}`}]`]));
    screen.dataset.call = t.call;
    const command = body.querySelector('.command')?.scrollTop ?? 0;
    body.replaceChildren(...head(s, t),
      el('pre', { className: 'command', textContent: `$ ${t.command}` }), screen);
    body.querySelector('.command').scrollTop = command;
    screen.scrollTop = follow ? screen.scrollHeight : top;
  }

  setInterval(() => { if (node.isConnected) for (const x of node.querySelectorAll('[data-start]')) x.textContent = elapsed(Date.now() - x.dataset.start); }, 1000);
  return { node, draw, select(t) { selected = t; shown = ''; draw(last); } };
}
