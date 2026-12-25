// Updating the CLIs in the background. What it is doing stays known while Settings is closed.

/** `before` and `after` are versions, `text` is what the CLI said. */
export function outcome(before, after, text = '') {
  if (!after) return { phase: 'failed', text: 'It was updated, but its version cannot be read. Restart the app and try again.' };
  if (after !== before) return { phase: 'done', text: before ? `Updated from ${before} to ${after}.` : `Updated to ${after}.` };
  // Some installations only say which command to use instead.
  const last = text.trim().split('\n').pop().trim();
  if (!last || /up[ -]to[ -]date|latest|already|installed devin/i.test(text)) return { phase: 'same', text: `Version ${after} is the latest.` };
  return { phase: 'failed', text: `Still version ${after}. ${last}` };
}

/** `idle(agent)` resolves when the agent is not working; `changed(agent, version)` runs after a new version was installed. */
export function updater({ install, read, busy, idle, changed }) {
  const states = new Map(), watchers = new Map();
  const tell = (agent, state) => { states.set(agent.id, state); watchers.get(agent.id)?.(state); };
  const active = (agent) => ['waiting', 'running'].includes(states.get(agent.id)?.phase);
  return {
    active,
    /** Only the newest Settings page is told. An old result is forgotten when the page opens again. */
    watch(agent, run) {
      if (!active(agent)) states.delete(agent.id);
      watchers.set(agent.id, run);
      run(states.get(agent.id) ?? null);
    },
    async run(agent) {
      if (active(agent)) return;
      // Windows cannot replace Devin while it is used. Claude updates itself next to the version that is running.
      if (agent.id === 'devin' && busy(agent)) { tell(agent, { phase: 'waiting', text: `The update starts as soon as ${agent.name} is done…` }); await idle(agent); }
      tell(agent, { phase: 'running', text: `Updating ${agent.name}… This can take a few minutes.` });
      try {
        const before = await read(agent), text = await install(agent), after = await read(agent), result = outcome(before, after, text);
        tell(agent, result);
        if (result.phase === 'done') await changed(agent, after);
      } catch (e) { tell(agent, { phase: 'failed', text: `Not updated. ${e?.message ?? e}` }); }
    },
  };
}
