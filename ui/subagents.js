// Pure functions: keep track of subagents. Their records have the shape of background tasks, plus details about the subagent.
const M = 'cognition.ai/';

/** The ID of the subagent an update came from, or null for the main agent. */
export function ownerOf(u) {
  const id = u._meta?.[`${M}subagent_context`]?.parentAgentId;
  return id && id !== 'root' ? id : null;
}

/** Handles the marks for start and end. The result is the record that changed, or null when the update is no such mark. */
export function trackAgent(agents, u, live, now = Date.now()) {
  const started = u._meta?.[`${M}subagent_started`], completed = u._meta?.[`${M}subagent_completed`], paused = u._meta?.[`${M}subagent_paused`];
  const id = (started ?? completed ?? paused)?.agentId;
  if (!id) return null;
  if (!agents.has(id)) agents.set(id, { kind: 'agent', id, call: null, command: 'Subagent', task: '', profile: '', model: '', background: false, parent: null, start: now, end: null, code: null, stopping: false, summary: '' });
  const a = agents.get(id);
  if (started) Object.assign(a, { command: started.title || a.command, task: started.task ?? '', profile: started.profile ?? '', model: started.model ?? '', background: Boolean(started.isBackground), parent: ownerOf(u), end: live ? null : now, code: live ? null : 0 });
  if (completed) Object.assign(a, { end: now, code: completed.success === false ? 1 : 0, summary: completed.summary ?? '' });
  return a;
}
