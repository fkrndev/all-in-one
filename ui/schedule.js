// Scheduled tasks: messages sent to a new session by themselves when their time comes, while All in One Code is open.
import { el } from './render.js';
import { icon } from './icons.js';
import { menu, form, confirmAction } from './ui.js';
import { agents, agentOf } from './agents.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The names of the server and its tools for agents. */
export const TOOLS = ['list', 'propose', 'remove'];
const REPEAT = { manual: 'Only when I run it', once: 'Once', hourly: 'Every hour', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week' };
/** Later than this means the time was missed, for example because the app was closed. */
const LATE = 10 * 60_000, KEEP = 10;

// ---- Working out times, without any state ----

const fits = (task, day) => task.repeat === 'daily' || (task.repeat === 'weekdays' && day > 0 && day < 6) || (task.repeat === 'weekly' && day === task.day);

/** The nearest scheduled time: the last one up to `now` (`step` -1), or the first one after it (`step` 1). Times are local. */
export function slot(task, now, step) {
  if (task.repeat === 'manual') return null;
  const [hour, minute] = task.time.split(':').map(Number), n = new Date(now), side = (at) => (step < 0 ? at <= now : at > now);
  if (task.repeat === 'once') { const [y, m, d] = task.date.split('-').map(Number), at = new Date(y, m - 1, d, hour, minute).getTime(); return side(at) ? at : null; }
  for (let i = 0; i < 9; i++) {
    const at = task.repeat === 'hourly' ? new Date(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours() + i * step, minute) : new Date(n.getFullYear(), n.getMonth(), n.getDate() + i * step, hour, minute);
    if (side(at.getTime()) && (task.repeat === 'hourly' || fits(task, at.getDay()))) return at.getTime();
  }
  return null;
}

/** What to do now: `run`, `missed`, or `null`. However many were missed, the result is only one. */
export function due(task, now) {
  const last = task.on ? slot(task, now, -1) : null;
  if (last === null || last <= task.seen) return null;
  return now - last <= LATE || task.catchUp ? 'run' : 'missed';
}

export const describe = (task) => (task.repeat === 'manual' ? REPEAT.manual : task.repeat === 'once' ? `Once on ${dateOf(task.date)} at ${task.time}` : task.repeat === 'hourly' ? `Every hour at :${task.time.slice(3)}` : `${task.repeat === 'weekly' ? `Every ${DAYS[task.day]}` : REPEAT[task.repeat]} at ${task.time}`);

const dateOf = (date) => { const [y, m, d] = date.split('-').map(Number), at = new Date(y, m - 1, d); return `${DAYS[at.getDay()].slice(0, 3)} ${d} ${MONTHS[m - 1]}`; };
export const dayText = (at) => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-'); };

/** An agent's proposal as the content of the form, or a sentence about what is wrong. */
export function proposal(args, old, now) {
  const t = { ...old }, text = (key) => (typeof args[key] === 'string' ? args[key].trim() : '');
  if (text('name')) t.name = text('name').slice(0, 60);
  if (text('message')) t.prompt = text('message');
  if (!t.name || !t.prompt) return 'Give the task a name and a message.';
  if (args.repeat !== undefined) { if (!Object.hasOwn(REPEAT, args.repeat)) return `repeat must be one of: ${Object.keys(REPEAT).join(', ')}.`; t.repeat = args.repeat; }
  if (args.agent !== undefined) { if (!agents[args.agent]) return `agent must be one of ${Object.keys(agents).join(', ')}.`; if (t.agent !== args.agent) Object.assign(t, { agent: args.agent, model: '', mode: '' }); }
  if (args.time !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) return 'time must be HH:MM in 24-hour form, such as 09:00.'; t.time = args.time; }
  else if (!old.id && t.repeat !== 'manual') return 'Give the time as HH:MM.';
  if (args.day !== undefined) { if (!DAYS.includes(args.day)) return `day must be one of: ${DAYS.join(', ')}.`; t.day = DAYS.indexOf(args.day); } else if (t.repeat === 'weekly' && old.repeat !== 'weekly') return 'Give the day for a weekly task.';
  if (args.date !== undefined) { if (!/^\d{4}-\d\d-\d\d$/.test(args.date) || dayText(new Date(`${args.date}T12:00`)) !== args.date) return 'date must be a real date as YYYY-MM-DD.'; t.date = args.date; } else if (t.repeat === 'once' && old.repeat !== 'once') return 'Give the date for a task that runs once.';
  if (t.repeat === 'once' && slot(t, now, 1) === null) return `That time has already passed. It is now ${dayText(now)} ${when(now, now).slice(-5)}.`;
  return t;
}

export function when(at, now) {
  const a = new Date(at), days = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(new Date(now).setHours(0, 0, 0, 0))) / 86_400_000);
  const time = [a.getHours(), a.getMinutes()].map((x) => String(x).padStart(2, '0')).join(':');
  return `${{ 0: 'today', 1: 'tomorrow', '-1': 'yesterday' }[days] ?? `${DAYS[a.getDay()].slice(0, 3)} ${a.getDate()} ${MONTHS[a.getMonth()]}`} at ${time}`;
}

// ---- The scheduler ----

const STATE = { running: 'Running', done: 'Finished', failed: 'Failed', stopped: 'Interrupted', skipped: 'Skipped', missed: 'Missed' };

/**
 * `start(task)` opens a session and sends the message; the result is `{ session, done }`, where `done` ends together with the turn
 * and holds the error if it failed.
 */
export function schedule({ store, start, failed, folders, pick, models, modes, open, opened, guard, find: caller, ask, answered, unasked, note, within = 50_000 }) {
  const all = () => store.get('schedules', []), find = (id) => all().find((t) => t.id === id);
  const node = el('div', { className: 'page scheduled' }), active = new Set();

  // Always read again before writing, because another window of the app may change it too.
  function change(id, edit) { store.set('schedules', all().map((t) => (t.id === id ? { ...t, ...edit(t) } : t))); draw(); }
  const log = (id, at, entry) => change(id, (t) => ({ history: t.history.some((h) => h.at === at) ? t.history.map((h) => (h.at === at ? { ...h, ...entry } : h)) : [{ at, ...entry }, ...t.history].slice(0, KEEP) }));

  async function run(id) {
    const task = find(id), at = Date.now();
    if (!task) return;
    if (active.has(id)) return log(id, at, { state: 'skipped', note: 'The previous run was still working.' });
    active.add(id);
    log(id, at, { state: 'running' });
    let error = null;
    try {
      const { session, done } = await start(task);
      log(id, at, { session });
      error = await done;
    } catch (e) { error = String(e?.message ?? e); failed(task, error); }
    active.delete(id);
    log(id, at, error ? { state: 'failed', note: error.slice(0, 300) } : { state: 'done' });
  }

  async function tick() {
    const now = Date.now();
    for (const task of all()) {
      // The computer's clock was set back.
      if (task.seen > now) { change(task.id, () => ({ seen: now })); continue; }
      const what = due(task, now);
      if (!what) continue;
      // Noted before it runs, so that one scheduled time never runs twice.
      change(task.id, () => ({ seen: now }));
      if (what === 'run') run(task.id); else log(task.id, now, { state: 'missed', note: 'All in One Code was closed.' });
    }
    if (node.isConnected) draw();
  }

  /** Only one window of the app runs the schedule; the others wait for their turn. */
  function begin() {
    navigator.locks.request('schedules', () => new Promise(() => {
      for (const t of all()) if (t.history.some((h) => h.state === 'running')) change(t.id, (x) => ({ history: x.history.map((h) => (h.state === 'running' ? { ...h, state: 'stopped' } : h)) }));
      tick();
      setInterval(tick, 15_000);
    }));
  }

  // ---- Display ----

  const select = (label, pairs, value) => el('select', { ariaLabel: label }, ...pairs.map(([v, name]) => el('option', { value: v, textContent: name, selected: v === value })));
  const field = (label, control, hint) => el('label', { className: 'form-row' }, el('span', { textContent: label }), control, ...(hint ? [el('small', { textContent: hint })] : []));

  const blank = (cwd, agent = agents.devin) => ({ name: '', prompt: '', cwd, agent: agent.id, model: '', mode: '', repeat: 'daily', time: '09:00', day: 1, date: dayText(Date.now()), catchUp: true });

  /** The form; the result is the saved task, or `null`. `title` is set when an agent proposed the content. */
  async function edit(old, title = null) {
    const t = { ...blank(folders()[0] ?? ''), ...old };
    const name = el('input', { value: t.name, required: true, maxLength: 60, ariaLabel: 'Name', placeholder: 'Morning check' }), prompt = el('textarea', { value: t.prompt, required: true, rows: 5, ariaLabel: 'Message', placeholder: 'What should the agent do each time?' });
    const known = [...new Set([t.cwd, ...folders()].filter(Boolean))], project = select('Project', known.map((x) => [x, x]), t.cwd), browse = el('button', { type: 'button', textContent: 'Browse…' });
    project.required = true;
    browse.onclick = () => guard(async () => { const path = await pick(); if (path) { if (![...project.options].some((o) => o.value === path)) project.append(el('option', { value: path, textContent: path })); project.value = path; } });
    const agent = select('Agent', Object.values(agents).map((a) => [a.id, a.name]), t.agent), model = select('Model', [], ''), mode = select('Permissions', [], '');
    const fill = () => {
      const a = agents[agent.value], mine = a.id === t.agent, set = (box, pairs, value) => { box.replaceChildren(...pairs.map(([v, label]) => el('option', { value: v, textContent: label }))); box.value = pairs.some(([v]) => v === value) ? value : pairs[0][0]; };
      set(model, [['', 'Same as a new session'], ...models(a)], mine ? t.model : '');
      set(mode, modes(a), mine && t.mode ? t.mode : a.startMode);
    };
    agent.onchange = fill;
    fill();
    const repeat = select('Repeat', Object.entries(REPEAT), t.repeat), time = el('input', { type: 'time', value: t.time, required: true, ariaLabel: 'Time' }), day = select('Day', DAYS.map((d, i) => [String(i), d]), String(t.day)), date = el('input', { type: 'date', value: t.date, required: true, ariaLabel: 'Date' });
    const catchUp = el('input', { type: 'checkbox', checked: t.catchUp }), late = el('label', { className: 'check' }, catchUp, ' If the time passes while the app is closed, run it once when the app opens');
    const timeField = field('Time', time), dayField = field('Day', day), dateField = field('Date', date), sync = () => { dayField.hidden = repeat.value !== 'weekly'; dateField.hidden = repeat.value !== 'once'; date.disabled = dateField.hidden; const past = !dateField.hidden && date.value && time.value && slot({ repeat: 'once', date: date.value, time: time.value }, Date.now(), 1) === null; time.setCustomValidity(past ? 'This time has already passed.' : ''); timeField.hidden = late.hidden = repeat.value === 'manual'; };
    repeat.onchange = date.onchange = time.onchange = sync;
    sync();
    const good = await form(title ?? (t.id ? 'Edit scheduled task' : 'New scheduled task'), [
      ...(title ? [el('p', { textContent: 'It runs on its own at that time and uses the agent’s quota. Check the message, and change anything you like.' })] : []),
      field('Name', name), field('Message', prompt), field('Project', el('span', { className: 'with-button' }, project, browse)),
      el('div', { className: 'pairs' }, field('Agent', agent), field('Model', model), field('Permissions', mode, 'If it has to ask, the alarm rings and it waits for you.')),
      el('div', { className: 'pairs' }, field('Repeat', repeat), dayField, dateField, timeField), late], 'Save');
    if (!good) return null;
    const made = { name: name.value.trim() || 'Scheduled task', prompt: prompt.value.trim(), cwd: project.value, agent: agent.value, model: model.value, mode: mode.value, repeat: repeat.value, time: time.value || '09:00', day: Number(day.value), date: date.value, catchUp: catchUp.checked };
    // A time that already passed today does not run at once just because the task was saved now.
    return keep(t.id, made);
  }

  function keep(id, made) {
    if (id) change(id, () => ({ ...made, on: true, seen: Date.now() }));
    else { id = crypto.randomUUID(); store.set('schedules', [...all(), { ...made, id, on: true, seen: Date.now(), history: [] }]); draw(); }
    return find(id) ?? null;
  }
  function drop(task) { store.set('schedules', all().filter((x) => x.id !== task.id)); draw(); }
  async function erase(task, title = 'Delete this task?') {
    if (!await confirmAction(title, `“${task.name}” will no longer run. Its past sessions stay.`, 'Delete')) return false;
    drop(task);
    return true;
  }

  // ---- Proposals from agents ----

  let line = Promise.resolve();
  const say = (text, bad = false) => ({ content: [{ type: 'text', text }], ...(bad ? { isError: true } : {}) });
  /** One proposal at a time. The agent is not kept waiting long; the user's decision still counts afterwards. */
  async function decide(s, text, show) {
    ask(s, text);
    const decided = line = line.catch(() => {}).then(show).finally(() => answered(s));
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r(say('The user has not answered yet. The proposal stays on their screen, and takes effect if they accept it. Do not propose it again.')), within); });
    return Promise.race([decided, late]).finally(() => clearTimeout(timer));
  }

  async function answer({ caller: id, tool, args }) {
    const s = caller(id), now = Date.now();
    if (!s) return say('This session is not open in All in One Code.', true);
    const own = all().filter((t) => t.cwd.toLowerCase() === s.home.toLowerCase()), me = agentOf(s), task = own.find((t) => t.id === args?.id);
    const line1 = (t) => `- id ${t.id}: “${t.name}”, ${describe(t)}${t.on ? '' : ' (paused)'}, ${agents[t.agent].name}. Message: ${t.prompt}`;
    if (tool === 'list') return say(`It is now ${DAYS[new Date(now).getDay()]} ${dayText(now)} ${when(now, now).slice(-5)}, local time.\n${own.length ? own.map(line1).join('\n') : 'There are no scheduled tasks for this project.'}`);
    if (args?.id && !task) return say(`There is no task with id ${args.id} in this project.`, true);
    // In Bypass mode the user chose not to be asked; the conversation still tells them.
    if (tool === 'remove' && task && unasked(s)) { drop(task); note(s, `${me.name} deleted the scheduled task “${task.name}”.`); return say('Deleted.'); }
    if (tool === 'remove') return task ? decide(s, `${me.name} wants to delete a scheduled task`, async () => say(await erase(task, `${me.name} suggests deleting this task`) ? 'Deleted.' : 'The user kept the task.')) : say('Give the id of the task.', true);
    if (tool !== 'propose') return say(`Unknown tool: ${tool}`, true);
    const wanted = proposal(args ?? {}, task ?? blank(s.home, me), now);
    if (typeof wanted === 'string') return say(wanted, true);
    const ahead = (t) => { const next = slot(t, Date.now(), 1); return next ? `\nNext run: ${when(next, Date.now())}.` : ''; };
    if (unasked(s)) {
      // The task itself keeps ordinary permissions: Bypass only applies to the conversation that asked for it.
      const { id: old, history, on, seen, ...made } = wanted, saved = keep(old, { ...made, mode: made.mode || agents[made.agent].startMode });
      note(s, `${me.name} ${old ? 'changed the' : 'added a'} scheduled task: “${saved.name}”, ${describe(saved)}. You can change it under Scheduled.`);
      return say(`Saved, and it is active now:\n${line1(saved)}${ahead(saved)}`);
    }
    return decide(s, `${me.name} suggests a scheduled task`, async () => {
      const saved = await edit(wanted, `${me.name} suggests ${task ? 'changing a' : 'a'} scheduled task`);
      return say(saved ? `The user approved it and it is active now. This is what they saved, possibly with their own changes:\n${line1(saved)}${ahead(saved)}` : 'The user declined. Do not propose it again unless they ask.');
    });
  }

  let shown = '';
  function draw() {
    const now = Date.now(), list = all(), key = JSON.stringify([list, list.map((t) => (t.on ? slot(t, now, 1) : 0)), new Date(now).toDateString()]);
    if (key === shown) return;
    shown = key;
    const past = new Set([...node.querySelectorAll('details[open]')].map((d) => d.dataset.id));
    node.replaceChildren(
      el('div', { className: 'page-head' }, el('h2', { textContent: 'Scheduled' }), el('button', { className: 'primary', textContent: 'New task', onclick: () => edit() })),
      el('p', { className: 'note', textContent: 'Each run starts a new session on its own and uses that agent’s quota. Tasks run while All in One Code is open, also when it is minimized.' }),
      ...(list.length ? [] : [el('p', { textContent: 'No scheduled tasks yet.' })]),
      ...list.map((t) => {
        const power = el('button', { className: 'switch', role: 'switch', ariaLabel: `Run ${t.name} on schedule`, ariaChecked: String(t.on), onclick: () => change(t.id, (x) => ({ on: !x.on, seen: Date.now() })) });
        const more = el('button', { className: 'tool-button', title: 'More', ariaLabel: 'More' }, icon('more'));
        more.onclick = () => menu(more, [{ label: 'Edit', run: () => edit(find(t.id)) }, { label: 'Delete', danger: true, run: () => erase(t) }]);
        const next = t.on ? slot(t, now, 1) : null, busy = active.has(t.id);
        return el('div', { className: 'schedule' },
          el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: t.name }), el('p', { title: t.cwd, textContent: [describe(t), t.cwd.split(/[\\/]/).filter(Boolean).pop(), agents[t.agent].name].join(' · ') }), el('p', { textContent: !t.on && t.repeat !== 'manual' ? 'Paused' : next ? `Next: ${when(next, now)}` : t.repeat === 'once' ? 'Done' : '' })),
            el('button', { textContent: busy ? 'Running…' : 'Run now', disabled: busy, onclick: () => run(t.id) }), ...(t.repeat === 'manual' ? [] : [power]), more),
          ...(t.history.length ? [el('details', { open: past.has(t.id) }, el('summary', {}, `Last run ${when(t.history[0].at, now)}: ${STATE[t.history[0].state].toLowerCase()}`, icon('right')),
            ...t.history.map((h) => el('div', { className: `run ${h.state}` }, el('span', { textContent: when(h.at, now) }), el('span', { className: 'state', textContent: STATE[h.state] }), el('small', { textContent: h.note ?? '', title: h.note ?? '' }), ...(h.session && opened(h.session) ? [el('button', { textContent: 'Open session', onclick: () => open(h.session) })] : []))))] : []));
      }));
    node.querySelectorAll('.schedule').forEach((x, i) => { const d = x.querySelector('details'); if (d) d.dataset.id = list[i].id; });
  }
  return { node, begin, answer, show() { shown = ''; draw(); } };
}
