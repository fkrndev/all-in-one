// The task manager: what runs on this computer, and how busy its parts are. Measured only while it is on the screen.
import { el } from './render.js';
import { icon } from './icons.js';
import { clipboard, menuAt } from './ui.js';

const KEPT = 60;
const units = (n, step, names) => { let i = 0; while (n >= step && i < names.length - 1) { n /= step; i++; } return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${names[i]}`; };
export const size = (n) => units(n, 1024, ['B', 'KB', 'MB', 'GB', 'TB']);
export const rate = (n) => `${size(n)}/s`;
const bits = (n) => units(n, 1000, ['bps', 'Kbps', 'Mbps', 'Gbps']);
const share = (n) => `${Math.round(n)}%`;
const most = (list) => list.reduce((max, x) => Math.max(max, x.percent), 0);
/** The four numbers shown next to the icon. */
export const brief = (x) => [['CPU', x.cpu.percent], ['Memory', x.memory.percent], ['Disk', most(x.disks)], ['Network', most(x.networks)]].map(([name, n]) => `${name} ${share(n)}`);

export const plain = (name) => name.replace(/\.exe$/i, '');
const agents = { devin: 'Devin', codex: 'Codex', claude: 'Claude Code', muse: 'Muse' };
const empty = () => ({ count: 0, cpu: 0, memory: 0 });
function addProcess(total, p) {
  total.count++;
  total.cpu += p.cpu;
  total.memory += p.memory;
}

/** Shared UI and services belong to the app total, never to each individual agent. */
export function usage(list) {
  const app = empty(), shared = empty();
  const rows = Object.fromEntries(Object.keys(agents).map((key) => [key, { local: empty(), desktop: empty() }]));
  for (const p of list) {
    if (p.own) {
      addProcess(app, p);
      addProcess(rows[p.agent]?.local ?? shared, p);
    } else if (rows[p.gui]) addProcess(rows[p.gui].desktop, p);
  }
  return { app, shared, rows };
}
const percent = (n) => n >= 0.05 ? n.toFixed(1) + '%' : '0%';

/** Processes with the same program together, sorted by `by`; `only` keeps those of this app, `wanted` those with that text. */
export function groups(list, { by = 'memory', down = true, only = false, wanted = '', titles = new Map() } = {}) {
  const all = new Map(), text = wanted.trim().toLowerCase();
  for (const p of list) {
    const agent = only && agents[p.agent];
    // What the program calls itself, as in the Task Manager of Windows; until that is known, its file.
    const own = titles.get(p.name.toLowerCase()) || plain(p.name), name = agent && own !== agent ? agent + ' \u00b7 ' + own : own;
    if ((only && !p.own) || (text && !p.name.toLowerCase().includes(text) && !name.toLowerCase().includes(text) && String(p.id) !== text)) continue;
    const key = (only ? (p.agent || 'app') + ':' : '') + p.name.toLowerCase(), g = all.get(key) ?? { key, name, list: [], cpu: 0, memory: 0, disk: 0, gpu: 0 };
    g.list.push(p);
    for (const k of ['cpu', 'memory', 'disk', 'gpu']) g[k] += p[k];
    all.set(key, g);
  }
  const order = (a, b) => (by === 'name' ? b.name.localeCompare(a.name) : b[by] - a[by]) * (down ? 1 : -1) || a.name.localeCompare(b.name) || (a.id ?? 0) - (b.id ?? 0);
  for (const g of all.values()) g.list.sort(order);
  return [...all.values()].sort(order);
}
const clock = (s) => `${Math.floor(s / 86_400)}:${[s / 3600 % 24, s / 60 % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':')}`;

const NS = 'http://www.w3.org/2000/svg';
/** The last minute as a line with its area; the newest value is at the right. */
function graph(values, top, grid) {
  const svg = document.createElementNS(NS, 'svg'), w = KEPT - 1, max = top || Math.max(1, ...values) * 1.15, add = (name, set) => { const n = document.createElementNS(NS, name); for (const [k, v] of Object.entries(set)) n.setAttribute(k, v); svg.append(n); };
  svg.setAttribute('viewBox', `0 0 ${w} 100`); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  if (grid) add('path', { class: 'grid', d: [25, 50, 75].map((y) => `M0 ${y}H${w}`).join('') + [1, 2, 3, 4, 5].map((i) => `M${(w / 6) * i} 0V100`).join('') });
  const from = KEPT - values.length, line = values.map((v, i) => `${i ? 'L' : 'M'}${from + i} ${(100 - Math.min(1, v / max) * 100).toFixed(2)}`).join('');
  if (values.length > 1) { add('path', { class: 'area', d: `${line}L${w} 100L${from} 100Z` }); add('path', { class: 'line', d: line }); }
  return svg;
}

/** `shown(node)` puts the page on the screen, `confirm` asks the user, `guard` shows errors. */
export function taskManager({ invoke, guard, confirm, reveal, shown }) {
  const node = el('div', { className: 'page machine' }), past = new Map(), open = new Set(), rows = new Map();
  let tab = 'processes', by = 'memory', down = true, only = false, chosen = null, part = 'cpu', now = null, timer = null, turn = 0, trouble = '';
  const find = el('input', { type: 'search', placeholder: 'Name or process ID', ariaLabel: 'Search processes', oninput: () => drawRows() });
  const table = el('table', {}), head = el('tr', {}), body = el('tbody', {}), end = el('button', { type: 'button', textContent: 'End task', disabled: true, onclick: () => stop() });
  const parts = el('div', { className: 'machine-parts', role: 'group', ariaLabel: 'Parts of the computer' }), detail = el('div', { className: 'machine-detail' }), note = el('p', { className: 'note error', role: 'alert', hidden: true });
  const comparison = el('div', { className: 'machine-comparison' });
  table.append(el('thead', {}, head), body);
  const pick = (label, options, value, set) => el('div', { className: 'segments', role: 'group', ariaLabel: label }, ...options.map(([id, text]) => el('button', { type: 'button', textContent: text, ariaPressed: String(id === value()), onclick: () => { set(id); frame(); } })));

  function frame() {
    const list = tab === 'processes';
    node.replaceChildren(el('div', { className: 'machine-head' }, el('h2', { textContent: 'Task manager' }), pick('View', [['processes', 'Processes'], ['performance', 'Performance']], () => tab, (v) => { tab = v; tick(); }),
      ...(list ? [pick('Which processes', [[false, 'All'], [true, 'This app and what it started']], () => only, (v) => { only = v; }), find, end] : [])), note, ...(list ? [...(only ? [comparison] : []), el('div', { className: 'machine-list' }, table)] : [el('div', { className: 'machine-look' }, parts, detail)]));
    draw();
  }

  // ---- Processes ----

  const COLUMNS = [['name', 'Name'], ['cpu', 'CPU'], ['memory', 'Memory'], ['disk', 'Disk'], ['gpu', 'GPU']];
  function drawComparison({ app, shared, rows }) {
    const metric = (x) => x.count ? percent(x.cpu) + ' CPU \u00b7 ' + size(x.memory) : '\u2014';
    const cell = (x) => el('td', { textContent: metric(x), title: x.count ? String(x.count) + ' processes' : 'No process detected' });
    const labels = ['Agent', 'In this app', 'Separate desktop GUI'];
    const line = (label, local, desktop) => el('tr', {}, el('th', { scope: 'row', textContent: label }), cell(local), cell(desktop));
    comparison.replaceChildren(
      el('div', { className: 'machine-total' }, el('strong', { textContent: 'This app' }),
        el('span', { textContent: app.count + ' processes' }), el('strong', { textContent: metric(app) })),
      el('table', { ariaLabel: 'Live CPU and memory comparison' },
        el('thead', {}, el('tr', {}, ...labels.map((textContent) => el('th', { scope: 'col', textContent })))),
        el('tbody', {}, ...Object.entries(rows).filter(([id, x]) => id !== 'muse' || x.local.count).map(([id, x]) => line(agents[id], x.local, x.desktop)),
          line('App & helpers', shared, empty()))),
      el('small', { textContent: 'Live Windows processes only. Open a separate desktop window to compare. \u2014 means none detected.' }));
  }

  function drawHead() {
    const summary = only && now?.processes && usage(now.processes);
    if (summary) drawComparison(summary);
    const total = summary ? { cpu: summary.app.cpu, memory: summary.app.memory / now.memory.total * 100 } : now && { cpu: now.cpu.percent, memory: now.memory.percent, disk: most(now.disks), gpu: most(now.gpus) };
    const held = head.contains(document.activeElement) ? document.activeElement.dataset.by : null;
    head.replaceChildren(...COLUMNS.map(([id, label]) => {
      const b = el('button', { type: 'button', onclick: () => { if (by === id) down = !down; else { by = id; down = id !== 'name'; } draw(); } }, ...(total && total[id] != null ? [el('strong', { textContent: share(total[id]) })] : []), el('span', { textContent: `${label}${by === id ? (down === (id !== 'name') ? ' ↓' : ' ↑') : ''}` }));
      b.dataset.by = id;
      return el('th', { scope: 'col', ariaSort: by === id ? (down === (id !== 'name') ? 'descending' : 'ascending') : 'none' }, b);
    }));
    if (held) head.querySelector(`[data-by="${held}"]`)?.focus();
  }
  function row(key, make) { let r = rows.get(key); if (!r) rows.set(key, (r = make())); return r; }
  const heat = (cell, text, n, full) => { cell.textContent = text; cell.style.setProperty('--heat', `${Math.round(Math.min(1, n / full) * 55)}%`); };
  function fill(tr, x) {
    const cells = tr.children;
    heat(cells[1], x.cpu >= 0.05 ? `${x.cpu.toFixed(1)}%` : '0%', x.cpu, 40);
    heat(cells[2], size(x.memory), x.memory, now.memory.total / 6);
    heat(cells[3], x.disk >= 1024 ? rate(x.disk) : '0', x.disk, 50 * 1024 * 1024);
    heat(cells[4], x.gpu >= 0.05 ? `${x.gpu.toFixed(1)}%` : '0%', x.gpu, 60);
    tr.ariaSelected = String(chosen === tr.dataset.key);
  }
  function line(key, child) {
    const name = el('button', { type: 'button', className: 'machine-name' }), tr = el('tr', { className: child ? 'child' : '' }, el('th', { scope: 'row' }, name), el('td'), el('td'), el('td'), el('td'));
    tr.dataset.key = key;
    tr.onclick = () => { chosen = key; drawRows(); };
    tr.oncontextmenu = (e) => { e.preventDefault(); chosen = key; drawRows(); choices(e, key, child); };
    if (!child) { const unfold = () => { if (!open.delete(key)) open.add(key); }; name.onclick = (e) => { if (tr.dataset.many) { unfold(); if (e.target.closest('.icon')) e.stopPropagation(); drawRows(); } }; }
    return tr;
  }
  let again = null;
  /** What Windows knows about a program, asked once for each: `{ path, icon, title }`. */
  const looks = new Map(), titles = new Map();
  function look1(p) {
    const key = p.name.toLowerCase();
    if (!looks.has(key)) looks.set(key, invoke('program_look', { id: p.id, started: p.started }).catch(() => null).then((x) => { if (x?.title) { titles.set(key, x.title); again ??= setTimeout(() => { again = null; drawRows(); }, 60); } return x; }));
    return looks.get(key);
  }
  function badge(p) {
    const box = el('i', { className: 'machine-icon' }, icon('monitor'));
    look1(p).then((x) => { if (x?.icon) box.replaceChildren(el('img', { src: `data:image/png;base64,${x.icon}`, alt: '' })); });
    return box;
  }
  // Use exactly the processes on the visible row, including the PID and app filters.
  const targets = new Map();
  async function choices(e, key, child) {
    const all = targets.get(key) ?? [], { clientX: x, clientY: y } = e;
    if (!all.length) return;
    const { path } = (await look1(all[0])) ?? {};
    menuAt(document, x, y, [
      { label: 'End task', icon: 'close', danger: true, detail: all.length > 1 ? `${all.length} processes` : '', run: () => stop(all, true) },
      ...(!child && all.length > 1 ? [{ label: open.has(key) ? 'Collapse' : 'Expand', icon: open.has(key) ? 'down' : 'right', run: () => { if (!open.delete(key)) open.add(key); drawRows(); } }] : []), '-',
      ...(path ? [{ label: 'Open file location', icon: 'folder', run: () => guard(() => reveal(path)) }, { label: 'Copy path', icon: 'copy', run: () => clipboard().writeText(path) }] : []),
      { label: all.length > 1 ? 'Copy process IDs' : 'Copy process ID', icon: 'copy', run: () => clipboard().writeText(all.map((p) => p.id).join(', ')) },
    ]);
  }
  node.addEventListener('keydown', (e) => { if (tab === 'processes' && e.key === 'Delete' && chosen && !e.target.closest('input')) { e.preventDefault(); stop(); } });

  function drawRows() {
    if (!now?.processes) return;
    const list = groups(now.processes, { by, down, only, wanted: find.value, titles }), wanted = [];
    targets.clear();
    for (const g of list) {
      targets.set(g.key, g.list);
      const tr = row(g.key, () => line(g.key, false)), many = g.list.length > 1, unfolded = many && open.has(g.key), name = tr.querySelector('.machine-name'), label = `${g.name}${many ? ` (${g.list.length})` : ''}`;
      if (name.dataset.label !== label || name.ariaExpanded !== (many ? String(unfolded) : null)) {
        name.replaceChildren(...(many ? [icon(unfolded ? 'down' : 'right')] : []), name.querySelector('.machine-icon') ?? badge(g.list[0]), el('span', { textContent: label }));
        name.dataset.label = label; name.title = g.list[0].name;
        name.ariaExpanded = many ? String(unfolded) : null;
      }
      tr.dataset.many = many ? 'yes' : '';
      fill(tr, g);
      wanted.push(tr);
      if (unfolded) for (const p of g.list) { const key = `${p.id}:${p.started}`, c = row(key, () => line(key, true)); targets.set(key, [p]); c.querySelector('.machine-name').textContent = `${g.name} · ${p.id}`; fill(c, p); wanted.push(c); }
    }
    // Rows that stay are moved and not made again, so that the focus and the place in the list are kept.
    wanted.forEach((tr, i) => { if (body.children[i] !== tr) body.insertBefore(tr, body.children[i] ?? null); });
    while (body.children.length > wanted.length) body.lastChild.remove();
    for (const [key, tr] of rows) if (!tr.isConnected) rows.delete(key);
    if (chosen && !rows.has(chosen)) chosen = null;
    end.disabled = !chosen;
  }
  function stop(all = targets.get(chosen) ?? [], fromMenu = false) {
    if (!all.length) return;
    return guard(async () => {
      const name = plain(all[0].name), own = all.some((p) => p.own), text = [all.length > 1 ? `All ${all.length} processes of ${name} are ended.` : '', 'What is not saved there is lost.', own ? 'It belongs to this app, so agents or parts of the window can stop working.' : ''].filter(Boolean).join(' ');
      // The context menu can end one external process directly. Confirm groups and keyboard actions.
      if ((!fromMenu || own || all.length > 1) && !await confirm(`End ${name}?`, text, 'End task')) return;
      const failed = await invoke('end_processes', { list: all.map((p) => [p.id, p.started]) });
      chosen = null;
      tick();
      if (failed.length) throw `${name} was not ended completely. ${failed.slice(0, 3).join('. ')}`;
    });
  }

  // ---- Performance ----

  /** The parts, each with what its graph shows. */
  function look(x) {
    return [
      { id: 'cpu', name: 'CPU', about: x.cpu.name, value: x.cpu.percent, says: `${share(x.cpu.percent)}${x.cpu.mhz ? ` · ${(x.cpu.mhz / 1000).toFixed(2)} GHz` : ''}`, top: 100,
        facts: [['Utilization', share(x.cpu.percent)], ['Speed', x.cpu.mhz ? `${(x.cpu.mhz / 1000).toFixed(2)} GHz` : '–'], ['Base speed', x.cpu.base ? `${(x.cpu.base / 1000).toFixed(2)} GHz` : '–'], ['Logical processors', x.cpu.cores.length], ...(x.processes ? [['Processes', x.processes.length], ['Threads', x.threads.toLocaleString('en-US')]] : []), ['Handles', x.memory.handles.toLocaleString('en-US')], ['Up time', clock(x.up)]], cores: x.cpu.cores },
      { id: 'memory', name: 'Memory', about: size(x.memory.total), value: x.memory.percent, says: `${size(x.memory.used)} of ${size(x.memory.total)} · ${share(x.memory.percent)}`, top: 100,
        facts: [['In use', size(x.memory.used)], ['Available', size(x.memory.total - x.memory.used)], ['Committed', `${size(x.memory.committed)} of ${size(x.memory.limit)}`], ['Cached', size(x.memory.cached)]] },
      ...x.disks.map((d) => { const [number, ...letters] = d.name.split(' '); return { id: `disk ${number}`, name: `Disk ${number}`, about: letters.join(' '), value: d.percent, says: `${letters.join(' ')}${letters.length ? ' · ' : ''}${share(d.percent)}`, top: 100, facts: [['Active time', share(d.percent)], ['Read', rate(d.read)], ['Write', rate(d.write)], ['Average response', `${d.wait.toFixed(1)} ms`]] }; }),
      ...x.networks.map((n) => ({ id: `net ${n.name}`, name: /wi-?fi|wireless|802\.11/i.test(n.name) ? 'Wi-Fi' : 'Network', about: n.name, value: (n.in + n.out) * 8, says: `↓ ${bits(n.in * 8)}  ↑ ${bits(n.out * 8)}`, top: 0, facts: [['Receive', bits(n.in * 8)], ['Send', bits(n.out * 8)], ['Link speed', bits(n.width)], ['Utilization', `${n.percent.toFixed(1)}%`]] })),
      ...x.gpus.map((g, i) => ({ id: `gpu ${i}`, name: `GPU ${i}`, about: '', value: g.percent, says: share(g.percent), top: 100, facts: [['Utilization', share(g.percent)], ['Dedicated memory', size(g.memory)], ['Shared memory', size(g.shared)]] })),
    ];
  }
  function drawLook() {
    if (!now) return;
    const all = look(now), it = all.find((x) => x.id === part) ?? all[0], held = parts.contains(document.activeElement), top = parts.scrollTop;
    parts.replaceChildren(...all.map((x) => el('button', { type: 'button', ariaPressed: String(x === it), title: x.about, onclick: () => { part = x.id; drawLook(); } }, graph(past.get(x.id) ?? [], x.top), el('span', {}, el('strong', { textContent: x.name }), el('small', { textContent: x.says })))));
    parts.scrollTop = top;
    if (held) parts.querySelector('[aria-pressed="true"]')?.focus();
    detail.replaceChildren(el('div', { className: 'machine-title' }, el('h3', { textContent: it.name }), el('span', { textContent: it.about })), el('div', { className: 'machine-graph' }, graph(past.get(it.id) ?? [], it.top, true)), el('div', { className: 'machine-scale' }, el('span', { textContent: '60 seconds' }), el('span', { textContent: it.top ? 'up to 100%' : 'scaled to the highest' })),
      ...(it.cores ? [el('div', { className: 'machine-cores', title: 'Each logical processor' }, ...it.cores.map((n) => { const c = el('i'); c.style.setProperty('--level', `${Math.round(n)}%`); return c; }))] : []),
      el('dl', {}, ...it.facts.map(([name, value]) => el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: String(value) })))));
  }

  function draw() { note.hidden = !trouble; note.textContent = trouble; if (tab === 'processes') { drawHead(); drawRows(); } else drawLook(); }

  // ---- Measuring ----

  async function tick() {
    const mine = ++turn, list = tab === 'processes';
    clearTimeout(timer);
    try {
      const x = await invoke('machine', { processes: list || !now?.processes });
      if (mine !== turn) return;
      // The number of processes changes slowly, so the other view shows the last one.
      now = { ...x, processes: x.processes ?? now?.processes, threads: x.threads ?? now?.threads };
      trouble = '';
      for (const p of look(now)) past.set(p.id, [...(past.get(p.id) ?? []), p.value].slice(-KEPT));
    } catch (error) { trouble = String(error?.message ?? error); }
    if (mine !== turn) return;
    if (!node.isConnected) return leave();
    if (!document.hidden) draw();
    timer = setTimeout(tick, 1000);
  }
  function leave() { comparison.replaceChildren(); turn++; clearTimeout(timer); now = null; past.clear(); rows.clear(); body.replaceChildren(); }

  /** A few numbers next to the button while the mouse is on it. */
  function hint(button) {
    const tip = el('div', { id: 'machine-tip', popover: 'manual', role: 'status' });
    let on = false;
    document.body.append(tip);
    const place = () => { const b = button.getBoundingClientRect(), t = tip.getBoundingClientRect(); tip.style.left = `${b.left - t.width - 8}px`; tip.style.top = `${Math.max(8, Math.min(innerHeight - t.height - 8, b.top + b.height / 2 - t.height / 2))}px`; };
    async function run() {
      while (on) {
        const lines = await invoke('machine', { processes: false }).then(brief, (error) => [String(error)]);
        if (!on) return;
        tip.replaceChildren(...lines.map((textContent) => el('div', { textContent })));
        if (!tip.matches(':popover-open')) tip.showPopover();
        place();
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    const start = () => { if (on) return; on = true; tip.replaceChildren(el('div', { textContent: 'Measuring…' })); tip.showPopover(); place(); run(); }, stopIt = () => { on = false; if (tip.matches(':popover-open')) tip.hidePopover(); };
    button.addEventListener('pointerenter', start);
    button.addEventListener('pointerleave', stopIt);
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) start(); });
    button.addEventListener('blur', stopIt);
    button.addEventListener('click', stopIt);
  }

  return { hint, open() { leave(); shown(node); frame(); tick(); }, on: () => node.isConnected };
}
