// The history of one conversation per turn, kept as Blobs so that it does not stay in the page's memory. Only the last
// turns are drawn; the rest is drawn from here as the user scrolls up. Agents keep their own context.
import { isAuto } from './tasks.js';

const TEXT = new Set(['agent_message_chunk', 'agent_thought_chunk']);
export const KINDS = new Set(['user_message_chunk', ...TEXT, 'tool_call', 'tool_call_update', 'plan', 'agent_switch', 'choices']);

/** The message ID from the agent, or the app's own mark for a message just sent. */
export const markIn = (u) => u._meta?.['cognition.ai/clientMessageId'] ?? u._meta?.mark ?? null;

/** Turn 0 holds anything before the first message; turn `n` starts with the user's `n`th message. */
export function past() {
  const turns = [{ live: [], sealed: [] }];
  let last = null;
  const idOf = markIn;

  function add(u) {
    const user = u.sessionUpdate === 'user_message_chunk', auto = user && isAuto(u.content?.text ?? '');
    if (user && !auto && !(last?.user && last.id === idOf(u))) turns.push({ live: [], sealed: [] });
    const { live } = turns.at(-1), before = live.at(-1);
    // Answers arrive in pieces; the pieces are joined.
    if (TEXT.has(u.sessionUpdate) && before?.sessionUpdate === u.sessionUpdate && before.content?.type === 'text' && u.content?.type === 'text') { before.content.text += u.content.text; if (u.at) before.at = u.at; }
    else live.push(TEXT.has(u.sessionUpdate) ? { sessionUpdate: u.sessionUpdate, content: { ...u.content }, ...(u.at ? { at: u.at } : {}) } : u);
    last = { user: user && !auto, id: idOf(u) };
  }
  return {
    add,
    get count() { return turns.length - 1; },
    /** Adds when messages were sent and answered: { message: [sent, answered] }. Only for what is not sealed yet. */
    stamp(times) {
      for (const t of turns) {
        let done = null;
        for (const u of t.live) {
          if (u.sessionUpdate === 'user_message_chunk') { const known = times[idOf(u)]; done = known?.[1] ?? null; if (known) u.at = known[0]; } else if (done && u.sessionUpdate === 'agent_message_chunk') u.at = done;
        }
      }
    },
    /** Moves what is finished out of the page's memory. */
    seal() { for (const t of turns) if (t.live.length) { t.sealed.push(new Blob([JSON.stringify(t.live)])); t.live = []; } },
    async read(from, to) {
      const out = [];
      for (const t of turns.slice(from, to)) { for (const b of t.sealed) out.push(...JSON.parse(await b.text())); out.push(...t.live); }
      return out;
    },
  };
}

/** Finished tools, merged from their updates, without display nodes. */
export function merge(known, u) {
  const data = known.get(u.toolCallId) ?? {};
  for (const key of ['title', 'kind', 'status', 'content', 'locations', 'rawInput']) if (u[key] != null) data[key] = u[key];
  known.set(u.toolCallId, data);
  return data;
}
