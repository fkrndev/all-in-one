// Pure functions: keep track of commands Devin runs in the background.
const M = 'cognition.ai/';

/** Updates `tasks` (id → task) from one update of a tool step. `live` is false while history loads, `owner` is the subagent it came from. Answers whether anything changed. */
export function track(tasks, u, live, now = Date.now(), owner = null) {
  const meta = u._meta ?? {}, raw = meta[`${M}backgroundShellId`], id = raw == null ? null : String(raw);
  if (id && meta[`${M}kill`]) return end(tasks.get(id), null, now);
  // IDs can be used again; the `background` mark tells a new command from a step that only reads its output.
  const before = tasks.get(id), reused = before?.end != null && before.call !== u.toolCallId && meta[`${M}background`] === true;
  if (reused) { tasks.delete(id); tasks.set(`${id} ${before.call}`, before); }
  let changed = false;
  if (id && !tasks.has(id)) {
    changed = true;
    const command = meta[`${M}backgroundCommand`] ?? u.rawInput?.command ?? u.title ?? 'Command';
    tasks.set(id, { kind: 'command', id, call: u.toolCallId, command, start: now, end: live ? null : now, code: null, stopping: false, ...(owner ? { owner } : {}) });
  }
  const exit = meta.terminal_exit;
  if (!exit && u.status !== 'failed') return changed;
  for (const t of tasks.values()) if (t.call === u.toolCallId && end(t, exit ? exit.exit_code ?? null : 1, now)) changed = true;
  return changed;
}

export function end(task, code = null, now = Date.now()) {
  if (!task || task.end !== null) return false;
  Object.assign(task, { end: now, code });
  return true;
}
/** What the user stopped did not fail. */
export const failed = (task) => task.end !== null && Boolean(task.code) && !task.stopped;
/** Those that ended, the latest first. */
export const ended = (tasks) => tasks.filter((t) => t.end !== null).sort((a, b) => b.end - a.end);

export const isBackground = (u) => u._meta?.[`${M}backgroundShellId`] != null || u._meta?.[`${M}background`] === true;

/** How messages sent by All in One Code itself begin; also used to recognize them when history loads. */
export const AUTO = '[Automatic message from All in One Code]';
/** Including messages from before this app changed its name. */
export const isAuto = (text) => text.startsWith(AUTO) || text.startsWith('[Automatic message from Duet]');
const TAIL = 2000;
export const UNPAUSED = 'You were paused after going on by yourself many times in a row. The user lets you go on: take up what you were doing.';
export const CHANGED = 'The page you are watching has changed.', UNWATCHED = 'The page you asked for is no longer watched.', MOVED = 'The API you are watching has a new answer.';

/** From this version on, Devin wakes up by itself when its background command ends. */
export function wakesItself(version, since = [3000, 18, 2]) {
  const parts = (version ?? '').split('.').map(Number);
  if (parts.length < 3 || parts.some(Number.isNaN)) return false;
  const i = since.findIndex((n, at) => n !== parts[at]);
  return i < 0 || parts[i] > since[i];
}

/** Tells the agent that its background command ended. list: { id, command, code, output }. */
export function report(list) {
  const one = ({ kind, id, command, code, output }) => {
    const tail = output.trim().split('\n').slice(-20).join('\n').slice(-TAIL);
    if (kind === 'agent') return `Subagent: ${command}\nAgent ID: ${id}\nResult: ${code ? 'failed' : 'finished'}\n${tail ? `Summary:\n${tail}` : 'It returned no summary.'}`;
    return `Command: ${command}\nShell ID: ${id}\nExit code: ${code ?? 'unknown'}\n${tail ? `Last output:\n\`\`\`\n${tail}\n\`\`\`` : 'It printed nothing.'}`;
  };
  return `${AUTO} ${list.length === 1 ? 'Something you started in the background has finished.' : `${list.length} things you started in the background have finished.`}\n\n${list.map(one).join('\n\n')}\n\nContinue the task if this result matters for it. Otherwise reply in one short sentence.`;
}

const CUT = 'Your last response was cut off because it reached the output limit.';
const STEPS = 'You reached the step limit of one turn.';
/** The message for an agent whose answer was cut off. Those often cut off usually think too long before acting. */
export const resume = (times, why = 'max_tokens') => `${AUTO} ${why === 'max_tokens' ? CUT : STEPS} Continue from where it stopped, without starting over or repeating yourself. ${times > 1 ? 'This has happened several times in a row, so do not think it through again: take the next concrete step now, or write down what you have so far.' : 'Keep your reasoning short and work in smaller steps.'}`;

/** A short line for the conversation, from the same message. */
export function describe(text) {
  if (text.startsWith(`${AUTO} ${UNPAUSED}`)) return 'Going on.';
  if (text.startsWith(`${AUTO} The app was closed while you were working.`)) return 'The app was closed. Continuing where it stopped.';
  if (text.startsWith(`${AUTO} ${CHANGED}`)) return `${text.match(/^Page: https?:\/\/([^/\s]+)/m)?.[1] ?? 'The page'} changed. Continuing.`;
  if (text.startsWith(`${AUTO} ${MOVED}`)) return `${text.match(/^API: https?:\/\/([^/\s]+)/m)?.[1] ?? 'The API'} has a new answer. Continuing.`;
  if (text.startsWith(`${AUTO} New lines in a file you monitor.`)) return `New lines in ${text.match(/^File: (.*)$/m)?.[1] ?? 'a file'}. Continuing.`;
  if (text.startsWith(`${AUTO} The user wrote a message for your subagent.`)) return `Passing your message on to “${text.match(/^Subagent: (.*)$/m)?.[1] ?? 'the subagent'}”.`;
  if (text.startsWith(`${AUTO} The workflow you started has ended.`)) return `${text.match(/^Workflow: (.*)$/m)?.[1] ?? 'The workflow'} has ended. Continuing.`;
  if (text.startsWith(`${AUTO} The user answered your form.`)) return /^Sent: yes$/m.test(text) ? `${text.match(/^Form: (.*)$/m)?.[1] ?? 'Form'} filled in. Continuing.` : 'The form was not filled in. Continuing.';
  if (text.startsWith(`${AUTO} The user answered your card for environment variables.`)) { const names = text.match(/^Saved: (.*)$/m)?.[1]; return names ? `${names} saved. Continuing.` : 'The environment variables were not filled in. Continuing.'; }
  if (text.startsWith(`${AUTO} ${UNWATCHED}`)) return 'A page is no longer watched. Continuing.';
  if (text.includes(CUT)) return 'The answer was cut off at the output limit. Continuing.';
  if (text.startsWith(`${AUTO} Your usage limit is over.`)) return 'The usage limit is over. Continuing.';
  if (text.startsWith(`${AUTO} The time you set has passed.`)) return 'The wait is over. Continuing.';
  if (text.includes(STEPS)) return 'The step limit of one turn was reached. Continuing.';
  const names = [...text.matchAll(/^Command: (.*)\nShell ID: .*\nExit code: (.*)$/gm)].map((m) => `${m[1]} (exit ${m[2]})`);
  names.push(...[...text.matchAll(/^Subagent: (.*)\nAgent ID: .*\nResult: (.*)$/gm)].map((m) => `${m[1]} (subagent ${m[2]})`));
  return `Background ${names.length === 1 ? 'task' : 'tasks'} finished: ${names.join(', ')}`;
}
