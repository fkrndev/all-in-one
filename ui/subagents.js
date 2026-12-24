// Fungsi murni: melacak subagent. Catatannya punya bentuk yang sama dengan tugas latar, ditambah rincian subagent.
const M = 'cognition.ai/';

/** ID subagent yang menghasilkan pembaruan ini, atau null kalau dari agent utama. */
export function ownerOf(u) {
  const id = u._meta?.[`${M}subagent_context`]?.parentAgentId;
  return id && id !== 'root' ? id : null;
}

/** Memproses tanda mulai dan selesai. Hasilnya catatan yang berubah, atau null kalau pembaruan ini bukan tanda subagent. */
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
