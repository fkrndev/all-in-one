// Messages from the user to one subagent. Neither CLI lets another app talk to a subagent directly, so the main agent passes them on with
// its own tool: Claude also while the subagent works, Devin once it is done.
import { AUTO } from './tasks.js';

export const PASS = 'The user wrote a message for your subagent.';

export function passOn(a, text, claude) {
  const how = claude ? `with SendMessage to ${a.taskId}` : `by calling run_subagent with resume set to ${a.id}, in the background`;
  return `${AUTO} ${PASS}\n\nSubagent: ${a.command.replace(/\s+/g, ' ')}\n\nPass it on word for word ${how}, then end your turn. Do not answer it yourself, and do not repeat it here.\n\nMessage:\n${text}`;
}

/**
 * `claude(s)`: which way to go; `free(s)`: the main agent can take a message now; `deliver(s, text)` sends it one and settles when its turn
 * is over. A message waits in `a.outbox` as `{ id, text, state }`: waiting, passing, or failed.
 */
export function messenger({ claude, free, deliver, changed }) {
  const running = new WeakSet();
  let count = 0;

  /** Helpers that this app runs itself, and subagents of subagents, are out of reach for the main agent. */
  const can = (s, a) => a.kind === 'agent' && !a.cancel && !a.helper && !a.parent && !s.helperOf && (!claude(s) || Boolean(a.taskId));
  /** Why a message has to wait, or null. */
  const waits = (s, a) => (!claude(s) && a.end === null ? 'subagent' : free(s) ? null : 'agent');

  async function look(s) {
    if (running.has(s) || !free(s)) return;
    const a = [...s.agents.values()].find((x) => x.outbox?.some((m) => m.state === 'waiting') && can(s, x) && !waits(s, x));
    if (!a) return;
    const now = a.outbox.filter((m) => m.state === 'waiting');
    for (const m of now) m.state = 'passing';
    running.add(s);
    try { await deliver(s, passOn(a, now.map((m) => m.text).join('\n\n'), claude(s))); } catch { /* shown in the conversation */ }
    running.delete(s);
    // The main agent is done, and the subagent never got it.
    for (const m of now) if (m.state === 'passing') m.state = 'failed';
    changed();
    look(s);
  }

  return {
    can, waits, look,
    send(s, a, text) {
      if (!text.trim() || !can(s, a)) return false;
      (a.outbox ??= []).push({ id: ++count, text: text.trim(), state: 'waiting' });
      changed();
      look(s);
      return true;
    },
    again(s, a, m) { m.state = 'waiting'; changed(); look(s); },
    drop(a, m) { a.outbox = a.outbox.filter((x) => x !== m); changed(); },
    /** The subagent has it now, so it is part of its conversation. */
    arrived(a) { if (!a.outbox) return; for (const m of a.outbox) if (m.state === 'passing') m.state = 'sent'; a.outbox = a.outbox.filter((m) => m.state !== 'sent'); },
  };
}
