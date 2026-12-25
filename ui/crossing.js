// Between sessions: agents list, read and message other sessions, and suggest tasks for new ones.
import { agentOf } from './agents.js';
import { category } from './summary.js';
import { folderName, markOf } from './sidebar.js';

export const TOOLS = ['list', 'read', 'send', 'suggest'];
/** Chains of messages between sessions without a user message stop here, so two agents cannot answer each other forever. */
export const HOPS = 4;
const LONGEST = 12_000;

const HEAD = '[Message from another session in All in One Code]';
export const relay = (from, text) => `${HEAD}\nFrom: ${from.title.replace(/\s+/g, ' ')}\nSession id: ${from.id}\n\n${text}\n\n(Another agent of the same user wrote this, not the user. Your normal permissions apply. Your answer stays in this session; use the send tool of the sessions server only if it asks you to reply.)`;
/** The reverse: { title, id, text }, or `null` for an ordinary message. */
export function unrelay(text) {
  const m = text.startsWith(HEAD) && text.match(/^.*\nFrom: (.*)\nSession id: (.*)\n\n([^]*)$/);
  return m ? { title: m[1], id: m[2], text: m[3].replace(/\n\n\(Another agent of the same user wrote this[^]*$/, '') } : null;
}

/** The history as plain text, most complete at the end. */
export function asText(updates, name, longest = LONGEST) {
  const out = [], tools = new Map();
  let last = null;
  const line = (who, text) => { if (last === who && who !== 'step') out[out.length - 1] += text; else out.push(who === 'step' ? text : `${who}: ${text}`); last = who; };
  for (const u of updates) {
    if (u.sessionUpdate === 'user_message_chunk' && u.content?.type === 'text') { last = null; line('User', unrelay(u.content.text)?.text ?? u.content.text); }
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') line(name, u.content.text);
    if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') continue;
    const known = tools.get(u.toolCallId), data = { ...known?.data, ...Object.fromEntries(Object.entries(u).filter(([, v]) => v != null)) };
    const what = data.rawInput?.command ?? data.content?.find?.((c) => c.type === 'diff')?.path ?? data.locations?.[0]?.path ?? data.title ?? '';
    const text = `  (${category(data)} ${String(what).replace(/\s+/g, ' ').slice(0, 160)}${data.status === 'failed' ? ', failed' : ''})`;
    if (known) { known.data = data; out[known.at] = text; } else { tools.set(u.toolCallId, { data, at: out.length }); line('step', text); }
  }
  const all = out.join('\n').trim();
  return all.length > longest ? `(earlier part left out)\n…${all.slice(-longest)}` : all;
}

const ago = (at, now = Date.now()) => { const m = Math.round((now - new Date(at)) / 60_000); return !at ? 'never' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };

/**
 * `sessions()`: all sessions that may be seen. `updates(s, n)`: the history of the last `n` messages. `allow(from, to, what)` asks the
 * user. `deliver(s, message)` sends or queues. `suggested(s, task)` shows the card.
 */
export function crossing({ limited = () => true, sessions, find, updates, allow, unasked, deliver, suggested }) {
  const say = (text, bad = false) => ({ content: [{ type: 'text', text }], ...(bad ? { isError: true } : {}) });
  const line = (s) => `- id ${markOf(s)}: “${s.title || 'Untitled'}”, ${agentOf(s).name}, in ${folderName(s.home)}, ${s.asks?.size ? 'waiting for the user' : s.busy ? 'working' : 'idle'}, last used ${s.busy ? 'just now' : ago(s.updatedAt)}`;
  const agreed = new Set();

  async function permit(from, to, what) {
    const key = [markOf(from), markOf(to), what].join();
    if (unasked(from) || agreed.has(key) || (what === 'read' && from.home.toLowerCase() === to.home.toLowerCase())) return true;
    if (!await allow(from, to, what)) return false;
    agreed.add(key);
    return true;
  }

  return {
    async answer({ caller, tool, args }) {
      const from = find(caller), a = args ?? {};
      if (!from) return say('This session is not open in All in One Code.', true);
      const others = sessions().filter((s) => s !== from).sort((x, y) => (y.updatedAt ?? '').localeCompare(x.updatedAt ?? ''));
      if (tool === 'list') {
        const q = String(a.search ?? '').toLowerCase(), found = others.filter((s) => `${s.title} ${s.home}`.toLowerCase().includes(q));
        return say(found.length ? `${found.length} other ${found.length === 1 ? 'session' : 'sessions'}${q ? ' match' : ''}:\n${found.slice(0, 40).map(line).join('\n')}${found.length > 40 ? `\n(${found.length - 40} more; search to narrow it down)` : ''}\n\nThis session is “${from.title}”, id ${markOf(from)}.` : 'No other sessions match.');
      }
      if (tool === 'suggest') {
        const task = Object.fromEntries(['title', 'why', 'message'].map((k) => [k, String(a[k] ?? '').trim()]));
        if (!task.title || !task.message) return say('Give a title and a complete message.', true);
        suggested(from, { ...task, title: task.title.replace(/\s+/g, ' ').slice(0, 80) });
        return say('The user sees the suggestion as a card and decides. Do not start this task yourself unless they ask, and do not suggest it again.');
      }
      const to = others.find((s) => markOf(s) === a.session || s.id === a.session);
      if (!to) return say(`There is no session with id ${a.session}. Use list to see them.`, true);
      if (tool === 'read') {
        if (!await permit(from, to, 'read')) return say('The user did not allow you to read that session.', true);
        const text = asText(await updates(to, Math.min(20, Math.max(1, Math.round(Number(a.turns)) || 3))), agentOf(to).name);
        return say(`${line(to).slice(2)}\n\n${text || '(nothing yet)'}`);
      }
      if (tool !== 'send') return say(`Unknown tool: ${tool}`, true);
      const text = String(a.message ?? '').trim();
      if (!text) return say('Write a message.', true);
      const hops = (from.hops ?? 0) + 1;
      if (limited(from) && hops > HOPS) return say('These sessions have sent each other several messages without the user. Stop here and tell the user what is still open.', true);
      if (!await permit(from, to, 'send')) return say('The user did not allow you to send messages to that session.', true);
      const busy = to.busy, whole = relay({ title: from.title || 'Untitled', id: markOf(from) }, text);
      await deliver(to, { text: whole, blocks: [{ type: 'text', text: whole }], hops });
      return say(busy ? 'Queued. That agent reads it when its current work is finished.' : 'Sent. That agent is working on it now. Use read later to see its answer.');
    },
  };
}
