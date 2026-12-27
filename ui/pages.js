// The Skills, Connectors, Plugins and Rules pages.
import { el } from './render.js';
import { icon } from './icons.js';
import { parseSkills } from './summary.js';
import { menu, form, confirmAction } from './ui.js';
import { agents } from './agents.js';

const { invoke } = window.__TAURI__.core;
const TITLE = { skills: 'Skills', connectors: 'Connectors', plugins: 'Plugins', rules: 'Rules' };
const about = (agent) => ({
  skills: 'Type / in the message box to use a skill.',
  connectors: `MCP servers ${agent.name} can use. Open one to see its tools.`,
  plugins: `Plugins add skills, commands and connectors to ${agent.name}.`, rules: 'Instructions Devin follows in every session.',
});
const STATUS = { connected: 'Connected', connecting: 'Connecting…', not_started: 'Starts when needed', pending: 'Starting…', 'needs-auth': 'Needs you to sign in', disabled: 'Off', failed: 'Failed', error: 'Failed' };
export const statusText = (c, waiting) => (!c.enabled ? 'Off' : waiting ? 'Needs you to sign in' : STATUS[c.status] ?? (c.status ?? '').replaceAll('_', ' '));

const toggle = (label, on, change) => {
  const b = el('button', { type: 'button', className: 'switch', role: 'switch', ariaLabel: label, ariaChecked: String(on) });
  b.onclick = async (e) => { e.preventDefault(); b.disabled = true; try { if (await change(b.ariaChecked !== 'true')) b.ariaChecked = String(b.ariaChecked !== 'true'); } finally { b.disabled = false; } };
  return b;
};

// ---- Adding a connector ----

const GOOGLE = 'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true';
const KINDS = {
  github: { name: 'GitHub', detail: 'Issues, pull requests, code and releases' },
  google: { name: 'Gmail, Google Drive, Google Sheets', detail: 'Google’s own servers, one setup for all three' },
  database: { name: 'Database', detail: 'PostgreSQL, MySQL or SQLite' },
  other: { name: 'Another server…', detail: 'Any MCP server with an https address' },
};
const PORTS = { postgres: '5432', mysql: '3306' };

async function fill(kind) {
  const text = (label, more = {}) => el('input', { ariaLabel: label, autocomplete: 'off', spellcheck: false, required: true, ...more }), secret = (label, more) => text(label, { type: 'password', ...more });
  const row = (label, control, hint) => el('label', { className: 'form-row' }, el('span', { textContent: label }), control, ...(hint ? [el('small', { textContent: hint })] : []));
  const box = (label, checked = true) => { const input = el('input', { type: 'checkbox', checked, ariaLabel: label }); return { input, node: el('label', { className: 'check' }, input, ` ${label}`) }; };
  const link = (label, href) => el('a', { href, textContent: label }), pairs = (...nodes) => el('div', { className: 'pairs' }, ...nodes);
  const where = Object.values(agents).filter((a) => a !== agents.codex && a !== agents.muse).map((a) => ({ id: a.id, ...box(a.name) })), nodes = [];
  let read;
  if (kind === 'github') {
    const token = secret('Token'), only = box('Agents may only read, not change anything', false);
    nodes.push(el('p', {}, 'Create a token on GitHub, choose the repositories and permissions the agents may use, then paste it here. ', link('Create a token', 'https://github.com/settings/personal-access-tokens/new')), row('Token', token), only.node);
    read = () => ({ token: token.value, readOnly: only.input.checked });
  } else if (kind === 'google') {
    const id = text('Client ID', { placeholder: '….apps.googleusercontent.com' }), key = secret('Client secret'), parts = { gmail: box('Gmail'), drive: box('Google Drive'), sheets: box('Google Sheets') };
    nodes.push(el('p', {}, 'Google needs a client of your own, once. Open its page, keep “Desktop app”, follow the steps, then copy the client ID and secret here. ', link('Open the Google page', GOOGLE)), pairs(row('Client ID', id), row('Client secret', key)), el('div', { className: 'checks' }, ...Object.values(parts).map((p) => p.node)));
    read = () => ({ clientId: id.value, clientSecret: key.value, ...Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, p.input.checked])) });
  } else if (kind === 'database') {
    const engine = el('select', { ariaLabel: 'Type' }, ...[['postgres', 'PostgreSQL'], ['mysql', 'MySQL'], ['sqlite', 'SQLite']].map(([value, textContent]) => el('option', { value, textContent })));
    const f = { name: text('Name', { value: 'database' }), host: text('Host', { value: 'localhost' }), port: text('Port', { value: PORTS.postgres, inputMode: 'numeric' }), database: text('Database'), user: text('User'), password: secret('Password'), path: text('File', { placeholder: 'D:\\project\\data.db' }) };
    const server = [pairs(row('Host', f.host), row('Port', f.port), row('Database', f.database)), pairs(row('User', f.user), row('Password', f.password))], file = row('File', f.path);
    engine.onchange = () => { const lite = engine.value === 'sqlite'; for (const n of server) n.hidden = lite; file.hidden = !lite; for (const k of ['host', 'port', 'database', 'user', 'password']) f[k].disabled = lite; f.path.disabled = !lite; if (PORTS[engine.value]) f.port.value = PORTS[engine.value]; };
    nodes.push(el('p', { textContent: 'Agents can run any SQL this account allows. Use an account that can only read if they should not change data. The connection is tested before it is saved.' }), pairs(row('Type', engine), row('Name', f.name)), ...server, file);
    engine.onchange();
    read = () => ({ engine: engine.value, ...Object.fromEntries(Object.entries(f).map(([k, input]) => [k, input.value])) });
  } else {
    const name = text('Name', { pattern: '[A-Za-z0-9_\\-]+', title: 'Letters, numbers, - and _' }), url = text('Address', { type: 'url', placeholder: 'https://mcp.example.com/mcp' }), token = secret('Token', { required: false });
    nodes.push(el('p', { textContent: 'Only add servers you trust: agents read what they return and can use every tool they offer.' }), pairs(row('Name', name), row('Address', url)), row('Token', token, 'Leave empty if it needs no token, or if you sign in through the browser.'));
    read = () => ({ name: name.value, url: url.value, token: token.value });
  }
  const ok = await form({ github: 'Add GitHub', google: 'Add Gmail, Drive and Sheets', database: 'Add a database', other: 'Add a connector' }[kind], [...nodes, el('div', { className: 'checks' }, el('span', { textContent: 'For' }), ...where.map((w) => w.node)), el('p', { className: 'fine', textContent: 'Saved in the settings of Devin or Claude on this computer, for all projects. This app does not keep it.' })], 'Add');
  return ok ? { input: read(), agents: where.filter((w) => w.input.checked).map((w) => w.id) } : null;
}

/** The result of installing, with a sign-in button for those that need it. */
function installed(results, { guard, redraw }) {
  return el('div', { className: 'installed' }, ...results.map((r) => {
    const label = el('span', { textContent: `${r.name} · ${agents[r.agent].name}` }), state = el('small', { className: r.error ? 'bad' : '', textContent: r.error ?? (r.signIn ? 'Added. Sign in to finish' : 'Added') }), row = el('div', {}, label, state);
    if (!r.error && r.signIn) {
      const go = el('button', { type: 'button', textContent: 'Sign in' });
      go.onclick = async () => {
        go.disabled = true;
        go.textContent = 'Finish in your browser…';
        let done = false;
        await guard(async () => { await invoke('sign_in_connector', { agent: r.agent, name: r.name }); done = true; });
        if (done) { r.signIn = false; state.textContent = 'Signed in'; go.remove(); redraw(r); } else { go.disabled = false; go.textContent = 'Sign in'; }
      };
      row.append(go);
    }
    return row;
  }));
}

function connector(c, { agent, claude, guard, signIn, signedIn, changed, tools, toggleTool, removed }) {
  const mine = agent.extras, waiting = mine ? signIn.has(c.name) : c.status === 'needs-auth';
  const done = (action) => async (...args) => { let ok = false; await guard(async () => { await action(...args); ok = true; }); return ok; };
  const status = el('small', { textContent: statusText(c, waiting) }), list = el('div', { className: 'tools' });
  const power = toggle(c.name, c.enabled, done(async (on) => { await (mine ? invoke('set_connector', { name: c.name, enabled: on }) : claude({ subtype: 'mcp_toggle', serverName: c.name, enabled: on })); c.enabled = on; status.textContent = statusText(c, false); changed(); }));
  const bin = el('button', { type: 'button', className: 'tool-button', title: `Remove from ${agent.name}`, ariaLabel: `Remove ${c.name}` }, icon('close'));
  bin.onclick = async (e) => {
    e.preventDefault();
    if (await confirmAction(`Remove ${c.name}?`, `${agent.name} can no longer use it in any project. You can add it again later.`, 'Remove')) guard(async () => { await invoke('remove_connector', { agent: agent.id, name: c.name }); row.remove(); await removed(); });
  };
  const row = el('details', { className: 'connector' }, el('summary', {}, el('div', {}, el('strong', { textContent: c.name }), el('p', { textContent: c.detail })), status, ...(agent === agents.muse ? [] : [power, bin]), icon('right')), list);
  if (c.enabled && (waiting || (!mine && c.status === 'failed'))) {
    const again = el('button', { type: 'button', textContent: 'Reconnect' });
    again.onclick = async (e) => {
      e.preventDefault();
      again.disabled = true;
      again.textContent = 'Finish in your browser…';
      await guard(async () => { if (mine) { await invoke('sign_in_connector', { agent: agent.id, name: c.name }); signedIn(c.name); } else { if (waiting) await invoke('sign_in_connector', { agent: agent.id, name: c.name }); await claude({ subtype: 'mcp_reconnect', serverName: c.name }); c.status = 'connected'; } status.textContent = statusText(c, false); again.remove(); });
      again.disabled = false;
      again.textContent = 'Reconnect';
    };
    power.before(again);
  }
  row.ontoggle = async () => {
    if (!row.open || list.firstChild) return;
    if (!c.enabled || !tools) { list.replaceChildren(el('p', { className: 'note', textContent: c.enabled ? 'Open a session to see its tools.' : 'Turn this on to see its tools.' })); return; }
    list.replaceChildren(el('p', { className: 'note', textContent: 'Loading tools…' }));
    try {
      const found = await tools(c);
      if (mine) status.textContent = STATUS.connected;
      list.replaceChildren(...(found.length ? [] : [el('p', { className: 'note', textContent: 'This server has no tools.' })]), ...found.map((t) => el('div', { className: 'tool-item' },
        el('div', {}, el('strong', { textContent: t.title ?? t.name }), el('p', { textContent: t.description ?? '', title: t.description ?? '' })),
        ...(!mine ? [] : [toggle(t.name, !c.off.includes(t.name), done(async (on) => { await toggleTool(c, t.name); c.off = on ? c.off.filter((x) => x !== t.name) : [...c.off, t.name]; }))]))));
    } catch (error) { list.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
  };
  return row;
}

// ---- Plugins ----

const RISK = 'Plugins can run commands on your computer, with your rights. Only install what you trust.';
const FEW = 30;

async function plugins({ agent, guard, added }, frame) {
  const mine = agent.extras, news = el('div'), here = el('div'), catalog = el('div');
  let data = { installed: [], available: [] };
  const act = (b, busy, action, name) => guard(async () => {
    const label = b.textContent;
    b.disabled = true;
    b.textContent = busy;
    try { await invoke('change_plugin', { agent: agent.id, action, name }); await added(); await load(); } finally { b.disabled = false; b.textContent = label; }
  });
  const row = (p, ...controls) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: p.name }), el('p', { textContent: p.detail ?? '', title: p.detail ?? '' })), ...controls);

  function drawInstalled() {
    here.replaceChildren(...(data.installed.length ? [el('h3', { textContent: 'Installed' })] : [el('p', { textContent: 'No plugins installed yet.' })]), ...data.installed.map((p) => {
      const drop = el('button', { textContent: 'Remove', hidden: !p.removable });
      drop.onclick = async () => { if (await confirmAction(`Remove ${p.name}?`, `${agent.name} loses the skills and connectors it added.`, 'Remove')) act(drop, 'Removing…', 'remove', p.id); };
      const power = mine || !p.removable ? [] : [toggle(p.name, p.enabled, async (on) => { let ok = false; await guard(async () => { await invoke('change_plugin', { agent: agent.id, action: on ? 'enable' : 'disable', name: p.id }); ok = true; await added(); }); return ok; })];
      return row({ ...p, detail: [p.detail, p.removable ? '' : 'Managed by your Claude account or project'].filter(Boolean).join(' · ') }, el('small', { textContent: /^\d/.test(p.version ?? '') ? p.version : '' }), drop, ...power);
    }));
  }
  function drawCatalog() {
    if (mine) return;
    const field = el('input', { type: 'search', placeholder: `Search ${data.available.length.toLocaleString('en')} plugins`, ariaLabel: 'Search plugins' }), list = el('div'), have = new Set(data.installed.map((p) => p.id));
    const draw = () => {
      const words = field.value.toLowerCase().split(/\s+/).filter(Boolean), rate = (p) => (p.name.toLowerCase() === words[0] ? 2 : words.every((w) => p.name.toLowerCase().includes(w)) ? 1 : 0);
      const found = data.available.filter((p) => !have.has(p.id) && words.every((w) => `${p.name} ${p.detail}`.toLowerCase().includes(w)));
      if (words.length) found.sort((a, b) => rate(b) - rate(a));
      list.replaceChildren(...found.slice(0, FEW).map((p) => {
        const get = el('button', { textContent: 'Install' });
        get.onclick = async () => { if (await confirmAction(`Install ${p.name}?`, [RISK, `From the marketplace “${p.from}”, for all projects.`], 'Install', false)) act(get, 'Installing…', 'install', p.id); };
        return row(p, el('small', { textContent: p.count ? `${p.count.toLocaleString('en')} installs` : '', title: p.from }), get);
      }), ...(found.length > FEW ? [el('p', { className: 'note', textContent: `${(found.length - FEW).toLocaleString('en')} more. Search to narrow it down.` })] : found.length ? [] : [el('p', { className: 'note', textContent: 'Nothing found.' })]));
    };
    field.oninput = draw;
    catalog.replaceChildren(el('h3', { textContent: 'Add more' }), field, list);
    draw();
  }
  async function load() { data = await invoke('list_plugins', { agent: agent.id }); drawInstalled(); drawCatalog(); }

  const add = el('button', { className: 'primary', textContent: mine ? 'Add plugin' : 'Add marketplace' });
  add.onclick = async () => {
    const field = el('input', { required: true, spellcheck: false, ariaLabel: 'Source', placeholder: mine ? 'owner/repo, a git address, or a folder' : 'owner/repo or a git address' });
    const ok = await form(mine ? 'Add a plugin' : 'Add a marketplace', [el('p', { textContent: mine ? RISK : 'A marketplace is a list of plugins kept on GitHub or another git server. Adding it installs nothing yet.' }), el('label', { className: 'form-row' }, el('span', { textContent: 'Source' }), field)], mine ? 'Continue' : 'Add');
    if (!ok) return;
    const source = field.value.trim();
    if (!mine) return act(add, 'Adding…', 'marketplace', source);
    guard(async () => {
      add.disabled = true;
      add.textContent = 'Looking…';
      let list;
      try { list = await invoke('preview_plugin', { source }); } finally { add.disabled = false; add.textContent = 'Add plugin'; }
      if (await confirmAction('Install this plugin?', [RISK, `Source: ${source}`, el('pre', { textContent: list })], 'Install', false)) act(add, 'Installing…', 'install', source);
    });
  };
  await load();
  const node = frame(news, here, catalog);
  node.firstChild.replaceWith(el('div', { className: 'page-head' }, node.firstChild.cloneNode(true), add));
  return node;
}

export async function page(kind, options) {
  const frame = (...rows) => el('div', { className: 'page' }, el('h2', { textContent: TITLE[kind] }), el('p', { className: 'note', textContent: about(options.agent)[kind] }), ...rows);
  if (kind === 'plugins') return plugins(options, frame);
  if (kind === 'connectors') {
    // The app itself is this connector. It has a page of its own, and agents get it once it is linked.
    const phone = await options.whatsapp.about(), chats = el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: 'WhatsApp' }), el('p', { textContent: phone.linked ? 'Your chats, for you and for every agent. New sessions can read them and answer when you ask.' : 'Read and answer your chats, yourself or by telling an agent. Unofficial.' })), el('small', { textContent: phone.on ? 'Connected' : phone.linked ? 'Linked, not connected' : 'Not connected' }), el('button', { type: 'button', textContent: phone.linked ? 'Open' : 'Connect', onclick: () => options.guard(() => options.whatsapp.open()) }));
    if (options.agent === agents.muse) {
      const cloud = el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: 'Muse cloud' }), el('p', { textContent: 'Manage cloud connectors and approve pending actions on muse.ai.' })), el('button', { type: 'button', textContent: 'Open muse.ai', onclick: options.openMuse }));
      const local = (await options.connectors()).filter((c) => c.name !== 'whatsapp');
      const note = local.length ? 'Muse receives results from these local tools, including files and screenshots.' : 'Open a Muse session to see the local tools available to it.';
      return frame(chats, cloud, el('h3', { textContent: 'On this computer' }), el('p', { className: 'note', textContent: note }), ...local.map((c) => connector(c, options)));
    }
    const list = (await options.connectors()).filter((c) => c.name !== 'whatsapp' || !/^http:\/\/127\.0\.0\.1/.test(c.detail ?? '')), add = el('button', { className: 'primary', textContent: 'Add connector' }), news = el('div');
    const node = frame(news, chats, ...(list.length ? list.map((c) => connector(c, options)) : [el('p', { textContent: 'No connectors yet.' })]));
    const head = el('div', { className: 'page-head' }, node.firstChild.cloneNode(true), add);
    node.firstChild.replaceWith(head);
    add.onclick = () => menu(add, Object.entries(KINDS).map(([kind, { name, detail }]) => ({ label: name, detail, run: async () => {
      const wanted = await fill(kind);
      if (!wanted) return;
      add.disabled = true;
      add.textContent = kind === 'database' ? 'Testing the connection…' : 'Adding…';
      await options.guard(async () => {
        const results = await invoke('add_connector', { kind, ...wanted });
        await options.added(results);
        news.replaceChildren(installed(results, { guard: options.guard, redraw: options.added }));
      });
      add.disabled = false;
      add.textContent = 'Add connector';
    } })));
    return node;
  }
  const own = kind === 'skills' && !options.agent.extras, text = own ? '' : await invoke('devin_info', { kind, cwd: options.cwd ?? null });
  const rows = kind === 'skills' ? (own ? options.skills() : parseSkills(text)).map((x) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: x.name }), el('p', { textContent: x.detail })), el('button', { textContent: 'Use', onclick: () => options.useSkill(x.name) }))) : [];
  return frame(...(rows.length ? rows : [el('pre', { textContent: text })]));
}
