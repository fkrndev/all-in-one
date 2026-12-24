// Halaman Skills, Connectors, Plugins, dan Rules.
import { el } from './render.js';
import { icon } from './icons.js';
import { agent } from './agents.js';
import { parseSkills } from './summary.js';

const { invoke } = window.__TAURI__.core;
const TITLE = { skills: 'Skills', connectors: 'Connectors', plugins: 'Plugins', rules: 'Rules' };
const ABOUT = {
  skills: 'Type / in the message box to use a skill.',
  connectors: `MCP servers ${agent.name} can use. Open one to see its tools and turn them on or off.`,
  plugins: `Plugins installed in ${agent.name}.`, rules: `Instructions ${agent.name} follows in every session.`,
};
const STATUS = { connected: 'Connected', connecting: 'Connecting…', not_started: 'Starts when needed', disabled: 'Off', failed: 'Failed', error: 'Failed' };
export const statusText = (c, waiting) => (!c.enabled ? 'Off' : waiting ? 'Needs you to sign in' : STATUS[c.status] ?? (c.status ?? '').replaceAll('_', ' '));

const toggle = (label, on, change) => {
  const b = el('button', { type: 'button', className: 'switch', role: 'switch', ariaLabel: label, ariaChecked: String(on) });
  b.onclick = async (e) => { e.preventDefault(); b.disabled = true; try { if (await change(b.ariaChecked !== 'true')) b.ariaChecked = String(b.ariaChecked !== 'true'); } finally { b.disabled = false; } };
  return b;
};

function connector(c, { guard, signIn, signedIn, changed, tools, toggleTool }) {
  const done = (action) => async (...args) => { let ok = false; await guard(async () => { await action(...args); ok = true; }); return ok; };
  const status = el('small', { textContent: statusText(c, signIn.has(c.name)) }), list = el('div', { className: 'tools' });
  const power = toggle(c.name, c.enabled, done(async (on) => { await invoke('set_connector', { name: c.name, enabled: on }); c.enabled = on; status.textContent = statusText(c, false); changed(); }));
  const row = el('details', { className: 'connector' }, el('summary', {}, el('div', {}, el('strong', { textContent: c.name }), el('p', { textContent: c.detail })), status, power, icon('right')), list);
  if (c.enabled && signIn.has(c.name)) {
    const again = el('button', { type: 'button', textContent: 'Reconnect' });
    again.onclick = async (e) => {
      e.preventDefault();
      again.disabled = true;
      again.textContent = 'Finish in your browser…';
      await guard(async () => { await invoke('sign_in_connector', { name: c.name }); signedIn(c.name); status.textContent = statusText(c, false); again.remove(); });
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
      status.textContent = STATUS.connected;
      list.replaceChildren(...(found.length ? [] : [el('p', { className: 'note', textContent: 'This server has no tools.' })]), ...found.map((t) => el('div', { className: 'tool-item' },
        el('div', {}, el('strong', { textContent: t.title ?? t.name }), el('p', { textContent: t.description ?? '', title: t.description ?? '' })),
        toggle(t.name, !c.off.includes(t.name), done(async (on) => { await toggleTool(c, t.name); c.off = on ? c.off.filter((x) => x !== t.name) : [...c.off, t.name]; })))));
    } catch (error) { list.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
  };
  return row;
}

export async function page(kind, options) {
  const frame = (...rows) => el('div', { className: 'page' }, el('h2', { textContent: TITLE[kind] }), el('p', { className: 'note', textContent: ABOUT[kind] }), ...rows);
  if (kind === 'connectors') {
    const list = await options.connectors();
    return frame(...(list.length ? list.map((c) => connector(c, options)) : [el('p', { textContent: 'No connectors yet. Add one with `devin mcp add` in the terminal.' })]));
  }
  const text = await invoke('devin_info', { kind });
  const rows = kind === 'skills' ? parseSkills(text).map((x) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: x.name }), el('p', { textContent: x.detail })), el('button', { textContent: 'Use', onclick: () => options.useSkill(x.name) }))) : [];
  return frame(...(rows.length ? rows : [el('pre', { textContent: text })]));
}
