// Pure functions: keep track of subagents. Their records have the shape of background tasks, plus details about the subagent.
const M = 'cognition.ai/';

/** The ID of the subagent an update came from, or null for the main agent. */
export function ownerOf(u) {
  const id = u._meta?.[`${M}subagent_context`]?.parentAgentId;
  return id && id !== 'root' ? id : null;
}

/**
 * Handles the marks for start, end and messages. The result is the record that changed, or null when the update is no such mark.
 * `news` on it is a message the subagent just got: `{ said, before }`, with what it had answered until then.
 */
export function trackAgent(agents, u, live, now = Date.now()) {
  const started = u._meta?.[`${M}subagent_started`], completed = u._meta?.[`${M}subagent_completed`], paused = u._meta?.[`${M}subagent_paused`], task = u._meta?.[`${M}subagent_task`], message = u._meta?.[`${M}subagent_message`];
  const mark = started ?? completed ?? paused ?? task ?? message;
  if (!mark?.agentId) return null;
  // Claude calls a subagent that goes on by the ID of its task.
  const known = mark.taskId ? [...agents.values()].find((a) => a.taskId === mark.taskId) : null, id = known?.id ?? mark.agentId;
  if (message) { if (!known) return {}; const before = known.earlier ?? ''; delete known.earlier; return Object.assign(known, { news: { said: message.message, before } }); }
  if (!agents.has(id)) agents.set(id, { kind: 'agent', id, call: null, command: 'Subagent', task: '', profile: '', model: '', background: false, parent: null, start: now, end: null, code: null, stopping: false, summary: '' });
  const a = agents.get(id);
  const again = () => Object.assign(a, { summary: '', stopped: false }, live ? { start: now, end: null, code: null } : {});
  if (task) {
    if (a.end !== null) { const earlier = a.summary; again(); if (earlier) a.earlier = earlier; }
    return Object.assign(a, { taskId: task.taskId, background: a.background || task.isBackground });
  }
  // Devin starts it again under the same ID; the task is then the new message.
  if (started && a.call === id && a.end !== null) { const before = a.summary; again(); return Object.assign(a, { background: Boolean(started.isBackground), news: { said: started.task ?? '', before } }); }
  a.call = id;
  if (started) Object.assign(a, { command: started.title || a.command, task: started.task ?? '', profile: started.profile ?? '', model: started.model ?? '', background: Boolean(started.isBackground), parent: ownerOf(u), end: live ? null : now, code: live ? null : 0 });
  if (completed) Object.assign(a, { end: now, code: completed.success === false ? 1 : 0, summary: completed.summary ?? '' });
  return a;
}
