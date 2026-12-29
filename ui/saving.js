// An estimate of how much reading the code map saved in a session: its answers, compared with the files they point to.

/** Of each answer only the first files count, because an agent would not have opened all of them. */
const FIRST = 5;
/** About as much as an agent gets when it reads a file once. */
const MOST = 60_000;

/** The code map's tool in the title of a step, or null. */
export const mapTool = (title) => /^(?:Calling|Called|Used) (\w+) from code-map$/.exec(title ?? '')?.[1] ?? null;
const textOf = (content) => (content ?? []).map((x) => x.content?.text ?? '').join('\n');
/** The files an answer names, as they are written there. */
export function filesIn(text) {
  const found = [...text.matchAll(/"file(?:_path)?":\s*"([^"]+)"|((?:[\w@.+-]+\/)+[\w@+-][\w@.+-]*\.[a-z]{1,5})\b(?!\/)/gi)].map((m) => m[1] ?? m[2]);
  return [...new Set(found)].slice(0, FIRST);
}

/** Notes a step. `true` when a new answer of the code map is complete. */
export function heed(uses, u) {
  if (!u.toolCallId) return false;
  if (mapTool(u.title) && !uses.has(u.toolCallId)) uses.set(u.toolCallId, { size: 0, files: [], done: false });
  const use = uses.get(u.toolCallId);
  if (!use) return false;
  const text = textOf(u.content);
  if (text) { use.size = text.length; use.files = filesIn(text); }
  if (u.status !== 'completed' || use.done) return false;
  return use.done = true;
}

/** `sizes`: file to bytes. A file counts once, however often it is named. Null as long as there is nothing to compare with. */
export function saved(uses, sizes) {
  const done = [...uses.values()].filter((x) => x.done), files = new Set(done.flatMap((x) => x.files));
  const read = [...files].reduce((sum, file) => sum + Math.min(MOST, sizes.get(file) ?? 0), 0), used = done.reduce((sum, x) => sum + x.size, 0);
  return { times: done.length, ...(read ? { percent: Math.max(0, Math.round((1 - used / read) * 100)), tokens: Math.max(0, Math.round((read - used) / 4)) } : { percent: null, tokens: 0 }) };
}
const short = (n) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`);
/** For the row in the panel, when the map is on. */
export function label({ times, percent, tokens }) {
  if (!times) return { action: 'On · not used', title: 'No agent has used the code map in this session yet. They decide when it is worth it, mostly in large projects.' };
  const often = `Used ${times} ${times === 1 ? 'time' : 'times'} in this session.`;
  if (percent === null) return { action: `Used ${times}×`, title: `${often} There is nothing to compare its answers with yet.` };
  return { action: `≈ ${percent}% saved`, title: `${often} About ${short(tokens)} tokens less than reading the files it pointed to. This is an estimate: nobody knows what the agent would have read without it.` };
}
