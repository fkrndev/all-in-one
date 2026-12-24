// Devin's tools for continuing later by itself. The app keeps the time and sends the message; see `announce` for background work.
import { AUTO } from './tasks.js';

export const TOOLS = ['when_done', 'after'];
const MOST = 5;
export const PASSED = 'The time you set has passed.';

/** `find(caller)` gives the session; `nudge(s, text)` sends an automatic message; `tell(s, text, label, run)` shows a line with a button. */
export function waker({ find, nudge, tell, note, now = Date.now }) {
  const waits = new Map();
  const say = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });
  const drop = (s, wait) => { clearTimeout(wait.timer); const list = waits.get(s); list?.delete(wait); if (!list?.size) waits.delete(s); };

  function whenDone(s) {
    const open = [...s.tasks.values(), ...s.agents.values()].filter((t) => t.end === null);
    if (!open.length) return say('Nothing you started in the background is running, so there is nothing to wait for. Start it in the background first. If it has already ended, use its result now.', true);
    return say(`You will be told in this conversation when this ends:\n${open.map((t) => `- ${t.command}`).join('\n')}\nEnd your turn now. Do not poll.`);
  }

  function after(s, { seconds, note: text }) {
    const wait = Math.round(Number(seconds)), what = String(text ?? '').trim().slice(0, 1000);
    if (!(wait >= 5 && wait <= 86_400)) return say('Give seconds as a number from 5 to 86400.', true);
    if (!what) return say('Say in note what to do then.', true);
    const list = waits.get(s) ?? new Set();
    if (list.size >= MOST) return say(`There are already ${MOST} waits in this conversation.`, true);
    const one = { timer: setTimeout(() => { drop(s, one); nudge(s, `${AUTO} ${PASSED}\n\nYour note: ${what}`); }, wait * 1000) };
    waits.set(s, list.add(one));
    const at = new Date(now() + wait * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    tell(s, `Continues by itself at ${at}`, 'Cancel', () => { if (!waits.get(s)?.has(one)) return; drop(s, one); note(s, 'It will not continue by itself.'); });
    return say(`You will get your note back in this conversation at ${at}. End your turn now.`);
  }

  return {
    answer({ tool, args, caller }) {
      const s = find(caller);
      if (!s) return say('This conversation is not open in the app.', true);
      return tool === 'after' ? after(s, args ?? {}) : whenDone(s);
    },
    /** The user pressed Stop, or the conversation is gone. */
    stop(s) { for (const wait of waits.get(s) ?? []) drop(s, wait); },
    waiting: (s) => waits.get(s)?.size ?? 0,
  };
}
