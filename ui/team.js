// Devin and Claude ask each other questions and give each other tasks. The agent that is asked works in a helper session that is not in the
// list of sessions; its steps show as a subagent, and its permissions are asked in the conversation that wanted help.
import { agents, agentOf, otherThan } from './agents.js';
import { elapsed } from './summary.js';

export const TOOLS = ['ask', 'assign', 'wait'];
/** Every tool request is answered before this, because agents may have a time limit of their own. */
const ANSWER_WITHIN = 50_000;

export function briefing(from, kind, text) {
  const how = kind === 'ask'
    ? 'Answer the question below. You may read the project, but do not change any files.'
    : 'Carry out the task below in the project folder. When you are done, reply with a short summary: what you did, which files you changed, and anything left open.';
  return `You are helping ${from}, another coding agent that works for the same user in the same project folder. ${how} Your reply goes back to ${from}, not to the user, so do not ask the user questions; state your assumptions instead.\n\n${text}`;
}

export function result(name, job) {
  if (job.error) return { content: [{ type: 'text', text: `${name} could not finish: ${job.error}` }], isError: true };
  const files = job.files.length ? `\n\nFiles ${name} changed:\n${job.files.map((f) => `- ${f}`).join('\n')}` : '';
  return { content: [{ type: 'text', text: `Reply from ${name} (another agent, not the user):\n\n${job.reply || '(no reply)'}${files}` }] };
}

/** `create` makes the helper session, `run` sends one message and waits for its turn to end. */
export function team({ find, allow, create, run, cancel, changed, within = ANSWER_WITHIN }) {
  let count = 0;

  const failure = (text) => ({ content: [{ type: 'text', text }], isError: true });

  async function start(s, agent, kind, title, text) {
    const id = `h${++count}`;
    s.jobs ??= new Map();
    const job = { id, agent, reply: '', files: [], error: null, over: false, start: Date.now() };
    s.jobs.set(id, job);
    const task = { kind: 'agent', id, call: null, command: `${agent.name}: ${title}`, task: text, profile: kind === 'ask' ? 'Question' : 'Task', model: '', background: false, parent: null, start: job.start, end: null, code: null, stopping: false, summary: '', view: null };
    // Left out when records are compared as JSON, because the helper session points back to this session.
    Object.defineProperty(task, 'helper', { value: null, writable: true, enumerable: false });
    job.task = task;
    const work = async () => {
      // The helper is used again, so that it remembers earlier questions.
      if (s.helper && agentOf(s.helper) !== agent) s.helper = null;
      s.helper ??= await create(s, agent);
      task.view = task.helper = s.helper;
      s.agents.set(id, task);
      changed(s);
      if (job.over) return;
      const done = await run(s.helper, kind, briefing(agentOf(s).name, kind, text));
      Object.assign(job, done);
    };
    // One at a time, because both could change the same files.
    job.done = (s.line = (s.line ?? Promise.resolve()).then(() => (job.over ? null : work())).catch((e) => { job.error = String(e?.message ?? e); }).then(() => {
      job.over = true;
      Object.assign(task, { end: Date.now(), code: job.error ? 1 : 0, summary: job.error ?? job.reply });
      changed(s);
    }));
    return job;
  }

  async function settle(s, job) {
    const { name } = job.agent;
    let timer;
    await Promise.race([job.done, new Promise((r) => { timer = setTimeout(r, within); })]);
    clearTimeout(timer);
    if (job.over) return result(name, job);
    return { content: [{ type: 'text', text: `${name} is still working (${elapsed(Date.now() - job.start)} so far). Call wait with job "${job.id}" to get the result. Do not start the same task again.` }] };
  }

  return {
    /** `kind` is the server that was used, named after the agent that is asked. */
    async answer({ caller, tool, args = {}, kind }) {
      const s = find(caller);
      if (!s) return failure('This session is not open in All in One Code.');
      const other = kind === 'muse' ? agents.muse : kind === 'claude' ? agents.claude : otherThan(agentOf(s));
      if (tool === 'wait') {
        const job = s.jobs?.get(String(args.job));
        return job ? settle(s, job) : failure(`There is no job “${args.job}”.`);
      }
      const text = String((tool === 'ask' ? args.question : args.task) ?? '').trim();
      if (!TOOLS.includes(tool) || !text) return failure('Say what you need.');
      if (!await allow(s, other)) return failure(`The user did not allow you to involve ${other.name}.`);
      const title = String(args.title ?? text).replace(/\s+/g, ' ').trim().slice(0, 60);
      return settle(s, await start(s, other, tool, title, text));
    },
    /** Stops one task, or all of them when the session is stopped. */
    stop(s, id = null) {
      for (const job of s.jobs?.values() ?? []) {
        if (job.over || (id && job.id !== id)) continue;
        job.error = 'The user stopped it.';
        job.over ||= !job.task.helper;
        if (job.task.helper) cancel(job.task.helper);
      }
    },
  };
}

export const modeFor = (agent, kind) => (agent === agents.devin ? (kind === 'ask' ? 'ask' : 'accept-edits') : kind === 'ask' ? 'default' : 'acceptEdits');
