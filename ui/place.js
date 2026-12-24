// Projects in WSL or on another computer. The app names their folders like Windows paths; the agents there know Linux paths.
import { el } from './render.js';
import { icon } from './icons.js';
import { form } from './ui.js';

const { invoke } = window.__TAURI__?.core ?? {};

/** `{ kind: 'wsl' | 'ssh', name, root }`, or `null` for a folder on this computer. */
export function placeOf(cwd) {
  const m = (cwd ?? '').replaceAll('/', '\\').match(/^\\\\(wsl\.localhost|wsl\$|ssh)\\([^\\]+)/i);
  return m ? { kind: /^ssh$/i.test(m[1]) ? 'ssh' : 'wsl', name: m[2], root: m[0] } : null;
}
/** The key the Rust side uses for the same place. */
export const placeKey = (cwd) => { const p = placeOf(cwd); return p ? `${p.kind}/${p.name}` : ''; };

/** A path as an agent in that place reports it, as the app knows it. */
export function outward(cwd, path) { const p = placeOf(cwd); return p && path?.startsWith('/') && !path.startsWith('//') ? p.root + path.replaceAll('/', '\\') : path; }
/** The reverse. WSL also reaches files on this computer; another computer does not. */
export function inward(cwd, path) {
  const p = placeOf(cwd), flat = path.replaceAll('/', '\\');
  if (!p) return path;
  if (flat.toLowerCase().startsWith(p.root.toLowerCase())) return flat.slice(p.root.length).replaceAll('\\', '/') || '/';
  if (/^[a-z]:/i.test(path)) { if (p.kind === 'wsl') return `/mnt/${path[0].toLowerCase()}${path.slice(2).replaceAll('\\', '/')}`; throw `${path.split(/[\\/]/).pop()} is on this computer, and the agent on ${p.name} cannot read it. Paste its text instead, or copy it there first.`; }
  return path;
}
/** Paths inside one update from the agent. */
export function mapped(cwd, u) {
  if (!placeOf(cwd) || (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update')) return u;
  const fix = (x) => (x?.path ? { ...x, path: outward(cwd, x.path) } : x);
  return { ...u, ...(u.content ? { content: u.content.map((c) => (c.type === 'diff' ? fix(c) : c)) } : {}), ...(u.locations ? { locations: u.locations.map(fix) } : {}) };
}

const INSTALL = { claude: 'curl -fsSL https://claude.ai/install.sh | bash', devin: 'curl -fsSL https://cli.devin.ai/install.sh | bash' };
/** What the user can do about an error from a place: `{ agent, command }` to install, or `{ terminal: true }`. */
export function remedy(error, cwd) {
  if (!placeOf(cwd)) return null;
  if (/(Claude Code|Devin CLI) is not installed on /.test(error)) { const agent = /Claude Code/.test(error) ? 'claude' : 'devin'; return { agent, command: INSTALL[agent] }; }
  return /does not know .* yet|did not accept the sign-in/.test(error) ? { terminal: true } : null;
}

const OTHER = '*other';
/** Choosing a folder in WSL or over SSH; the result is its path, or `null`. */
export async function pickPlace() {
  const { wsl, ssh } = await invoke('places');
  const options = [...wsl.map((n) => [`\\\\wsl.localhost\\${n}`, `${n} (WSL)`]), ...ssh.map((n) => [`\\\\ssh\\${n}`, `${n} (SSH)`]), [OTHER, 'Another computer over SSH…']];
  const where = el('select', { ariaLabel: 'Computer' }, ...options.map(([value, textContent]) => el('option', { value, textContent })));
  const host = el('input', { ariaLabel: 'Host', placeholder: 'me@server.example.com', spellcheck: false, autocapitalize: 'off' }), go = el('button', { type: 'button', textContent: 'Connect' }), other = el('span', { className: 'with-button' }, host, go);
  const path = el('input', { ariaLabel: 'Folder', required: true, spellcheck: false, placeholder: '/home/me/project' }), list = el('div', { className: 'place-list' });
  let root = '', turn = 0;
  const say = (text, bad = false) => list.replaceChildren(el('p', { className: `note ${bad ? 'error' : ''}`, textContent: text }));
  async function look(full) {
    const mine = ++turn;
    say('Connecting…');
    try {
      const found = await invoke('remote_folders', { path: full });
      if (mine !== turn) return;
      path.value = inward(root, found.path);
      const row = (name, to) => el('button', { type: 'button', onclick: () => look(to) }, icon('folder'), name);
      list.replaceChildren(...(path.value === '/' ? [] : [row('..', `${found.path.replace(/\\[^\\]*$/, '')}\\`)]), ...found.folders.map((name) => row(name, `${found.path.replace(/\\$/, '')}\\${name}`)), ...(found.folders.length ? [] : [el('p', { className: 'note', textContent: 'No folders in here.' })]));
      list.scrollTop = 0;
    } catch (error) { if (mine === turn) say(String(error), true); }
  }
  const start = (next) => { root = next; path.value = ''; look(root); };
  const choose = () => { other.hidden = where.value !== OTHER; if (other.hidden) start(where.value); else { turn++; root = ''; path.value = ''; say('Uses the SSH keys and settings of this Windows account.'); host.focus(); } };
  where.onchange = choose;
  go.onclick = () => { const name = host.value.trim(); if (/^[\w][\w.@-]*$/.test(name)) start(`\\\\ssh\\${name}`); else say('Write a host name, or user@host. Ports and other options belong in your SSH configuration file.', true); };
  host.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } };
  path.onkeydown = (e) => { if (e.key === 'Enter' && root) { e.preventDefault(); look(outward(root, path.value.trim())); } };
  const row = (label, control) => el('label', { className: 'form-row' }, el('span', { textContent: label }), control);
  setTimeout(choose);
  const ok = await form('Open a folder in WSL or over SSH', [el('p', { textContent: 'The agent, git and the terminal run there, with the programs and the sign-in of that computer.' }), row('Computer', where), other, row('Folder', path), list], 'Open');
  return ok && root && path.value.trim().startsWith('/') ? outward(root, path.value.trim().replace(/(.)\/+$/, '$1')) : null;
}
