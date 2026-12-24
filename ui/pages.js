// Halaman Skills, Connectors, Plugins, dan Rules dari CLI Devin.
import { el } from './render.js';
import { agent } from './agents.js';
import { parseConnectors, parseSkills } from './summary.js';

const { invoke } = window.__TAURI__.core;
const TITLE = { skills: 'Skills', connectors: 'Connectors', plugins: 'Plugins', rules: 'Rules' };
const ABOUT = {
  skills: 'Type / in the message box to use a skill.',
  connectors: `MCP servers ${agent.name} can use. Changes apply to new sessions.`,
  plugins: `Plugins installed in ${agent.name}.`, rules: `Instructions ${agent.name} follows in every session.`,
};

export async function page(kind, { useSkill, guard, changed, signIn, signedIn }) {
  const text = await invoke('devin_info', { kind });
  const item = (name, detail, ...more) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: name }), el('p', { textContent: detail })), ...more);
  let rows = [];
  if (kind === 'skills') rows = parseSkills(text).map((x) => item(x.name, x.detail, el('button', { textContent: 'Use', onclick: () => useSkill(x.name) })));
  if (kind === 'connectors') rows = parseConnectors(text).map((x) => {
    const toggle = el('button', { className: 'switch', role: 'switch', ariaChecked: String(x.enabled), ariaLabel: x.name });
    toggle.onclick = () => guard(async () => {
      toggle.disabled = true;
      try {
        await invoke('set_connector', { name: x.name, enabled: !x.enabled });
        x.enabled = !x.enabled;
        toggle.ariaChecked = String(x.enabled);
        changed();
      } finally { toggle.disabled = false; }
    });
    if (!x.enabled || !signIn.has(x.name)) return item(x.name, x.detail, toggle);
    const again = el('button', { textContent: 'Reconnect' });
    again.onclick = () => guard(async () => {
      again.disabled = true;
      again.textContent = 'Finish in your browser…';
      try { await invoke('sign_in_connector', { name: x.name }); signedIn(x.name); again.remove(); } finally { again.disabled = false; again.textContent = 'Reconnect'; }
    });
    return item(x.name, x.detail, again, toggle);
  });
  return el('div', { className: 'page' }, el('h2', { textContent: TITLE[kind] }), el('p', { className: 'note', textContent: ABOUT[kind] }),
    ...(rows.length ? rows : [el('pre', { textContent: text })]));
}
