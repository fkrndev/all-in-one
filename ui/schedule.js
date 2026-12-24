// Tugas terjadwal: pesan yang dikirim sendiri ke sesi baru pada waktunya, selama All in One Code terbuka.
import { el } from './render.js';
import { icon } from './icons.js';
import { menu, form, confirmAction } from './ui.js';
import { agents } from './agents.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPEAT = { manual: 'Only when I run it', hourly: 'Every hour', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week' };
/** Lebih lambat dari ini berarti waktunya terlewat, misalnya karena aplikasinya tertutup. */
const LATE = 10 * 60_000, KEEP = 10;

// ---- Hitungan waktu, tanpa keadaan ----

const fits = (task, day) => task.repeat === 'daily' || (task.repeat === 'weekdays' && day > 0 && day < 6) || (task.repeat === 'weekly' && day === task.day);

/** Jadwal terdekat: yang terakhir sampai `now` (`step` -1), atau yang pertama sesudahnya (`step` 1). Waktunya waktu setempat. */
export function slot(task, now, step) {
  if (task.repeat === 'manual') return null;
  const [hour, minute] = task.time.split(':').map(Number), n = new Date(now), side = (at) => (step < 0 ? at <= now : at > now);
  for (let i = 0; i < 9; i++) {
    const at = task.repeat === 'hourly' ? new Date(n.getFullYear(), n.getMonth(), n.getDate(), n.getHours() + i * step, minute) : new Date(n.getFullYear(), n.getMonth(), n.getDate() + i * step, hour, minute);
    if (side(at.getTime()) && (task.repeat === 'hourly' || fits(task, at.getDay()))) return at.getTime();
  }
  return null;
}

/** Apa yang harus dilakukan sekarang: `run`, `missed`, atau `null`. Berapa kali pun terlewat, hasilnya hanya satu. */
export function due(task, now) {
  const last = task.on ? slot(task, now, -1) : null;
  if (last === null || last <= task.seen) return null;
  return now - last <= LATE || task.catchUp ? 'run' : 'missed';
}

export const describe = (task) => (task.repeat === 'manual' ? REPEAT.manual : task.repeat === 'hourly' ? `Every hour at :${task.time.slice(3)}` : `${task.repeat === 'weekly' ? `Every ${DAYS[task.day]}` : REPEAT[task.repeat]} at ${task.time}`);

export function when(at, now) {
  const a = new Date(at), days = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(new Date(now).setHours(0, 0, 0, 0))) / 86_400_000);
  const time = [a.getHours(), a.getMinutes()].map((x) => String(x).padStart(2, '0')).join(':');
  return `${{ 0: 'today', 1: 'tomorrow', '-1': 'yesterday' }[days] ?? `${DAYS[a.getDay()].slice(0, 3)} ${a.getDate()} ${MONTHS[a.getMonth()]}`} at ${time}`;
}

// ---- Penjadwal ----

const STATE = { running: 'Running', done: 'Finished', failed: 'Failed', stopped: 'Interrupted', skipped: 'Skipped', missed: 'Missed' };

/**
 * `start(task)` membuka sesi dan mengirim pesannya; hasilnya `{ session, done }`, dengan `done` yang selesai bersama gilirannya
 * dan berisi galatnya kalau gagal.
 */
export function schedule({ store, start, failed, folders, pick, models, modes, open, opened, guard }) {
  const all = () => store.get('schedules', []), find = (id) => all().find((t) => t.id === id);
  const node = el('div', { className: 'page scheduled' }), active = new Set();

  // Selalu dibaca ulang sebelum ditulis, karena jendela aplikasi yang lain bisa mengubahnya juga.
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
      // Jam komputernya dimundurkan.
      if (task.seen > now) { change(task.id, () => ({ seen: now })); continue; }
      const what = due(task, now);
      if (!what) continue;
      // Dicatat sebelum dijalankan, supaya satu jadwal tidak pernah berjalan dua kali.
      change(task.id, () => ({ seen: now }));
      if (what === 'run') run(task.id); else log(task.id, now, { state: 'missed', note: 'All in One Code was closed.' });
    }
    if (node.isConnected) draw();
  }

  /** Hanya satu jendela aplikasi yang menjalankan jadwal; yang lain menunggu gilirannya. */
  function begin() {
    navigator.locks.request('schedules', () => new Promise(() => {
      for (const t of all()) if (t.history.some((h) => h.state === 'running')) change(t.id, (x) => ({ history: x.history.map((h) => (h.state === 'running' ? { ...h, state: 'stopped' } : h)) }));
      tick();
      setInterval(tick, 15_000);
    }));
  }

  // ---- Tampilan ----

  const select = (label, pairs, value) => el('select', { ariaLabel: label }, ...pairs.map(([v, name]) => el('option', { value: v, textContent: name, selected: v === value })));
  const field = (label, control, hint) => el('label', { className: 'form-row' }, el('span', { textContent: label }), control, ...(hint ? [el('small', { textContent: hint })] : []));

  async function edit(old) {
    const t = old ?? { name: '', prompt: '', cwd: folders()[0] ?? '', agent: agents.devin.id, model: '', mode: '', repeat: 'daily', time: '09:00', day: 1, catchUp: true };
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
    const repeat = select('Repeat', Object.entries(REPEAT), t.repeat), time = el('input', { type: 'time', value: t.time, required: true, ariaLabel: 'Time' }), day = select('Day', DAYS.map((d, i) => [String(i), d]), String(t.day));
    const catchUp = el('input', { type: 'checkbox', checked: t.catchUp }), late = el('label', { className: 'check' }, catchUp, ' If the time passes while the app is closed, run it once when the app opens');
    const timeField = field('Time', time), dayField = field('Day', day), sync = () => { dayField.hidden = repeat.value !== 'weekly'; timeField.hidden = late.hidden = repeat.value === 'manual'; };
    repeat.onchange = sync;
    sync();
    const good = await form(old ? 'Edit scheduled task' : 'New scheduled task', [
      field('Name', name), field('Message', prompt), field('Project', el('span', { className: 'with-button' }, project, browse)),
      el('div', { className: 'pairs' }, field('Agent', agent), field('Model', model), field('Permissions', mode, 'If it has to ask, the alarm rings and it waits for you.')),
      el('div', { className: 'pairs' }, field('Repeat', repeat), dayField, timeField), late], 'Save');
    if (!good) return;
    const made = { name: name.value.trim() || 'Scheduled task', prompt: prompt.value.trim(), cwd: project.value, agent: agent.value, model: model.value, mode: mode.value, repeat: repeat.value, time: time.value || '09:00', day: Number(day.value), catchUp: catchUp.checked };
    // Jadwal yang sudah lewat hari ini tidak langsung dijalankan hanya karena tugasnya baru disimpan.
    if (old) change(old.id, () => ({ ...made, seen: Date.now() }));
    else { store.set('schedules', [...all(), { ...made, id: crypto.randomUUID(), on: true, seen: Date.now(), history: [] }]); draw(); }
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
        more.onclick = () => menu(more, [{ label: 'Edit', run: () => edit(find(t.id)) }, { label: 'Delete', danger: true, run: async () => { if (await confirmAction('Delete this task?', `“${t.name}” will no longer run. Its past sessions stay.`, 'Delete')) { store.set('schedules', all().filter((x) => x.id !== t.id)); draw(); } } }]);
        const next = t.on ? slot(t, now, 1) : null, busy = active.has(t.id);
        return el('div', { className: 'schedule' },
          el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: t.name }), el('p', { title: t.cwd, textContent: [describe(t), t.cwd.split(/[\\/]/).filter(Boolean).pop(), agents[t.agent].name].join(' · ') }), el('p', { textContent: !t.on && t.repeat !== 'manual' ? 'Paused' : next ? `Next: ${when(next, now)}` : '' })),
            el('button', { textContent: busy ? 'Running…' : 'Run now', disabled: busy, onclick: () => run(t.id) }), ...(t.repeat === 'manual' ? [] : [power]), more),
          ...(t.history.length ? [el('details', { open: past.has(t.id) }, el('summary', {}, `Last run ${when(t.history[0].at, now)}: ${STATE[t.history[0].state].toLowerCase()}`, icon('right')),
            ...t.history.map((h) => el('div', { className: `run ${h.state}` }, el('span', { textContent: when(h.at, now) }), el('span', { className: 'state', textContent: STATE[h.state] }), el('small', { textContent: h.note ?? '', title: h.note ?? '' }), ...(h.session && opened(h.session) ? [el('button', { textContent: 'Open session', onclick: () => open(h.session) })] : []))))] : []));
      }));
    node.querySelectorAll('.schedule').forEach((x, i) => { const d = x.querySelector('details'); if (d) d.dataset.id = list[i].id; });
  }
  return { node, begin, show() { shown = ''; draw(); } };
}
