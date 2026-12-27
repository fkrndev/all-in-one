// Settings → Providers: every agent with its account and its command line.
import { el } from './render.js';
import { icon } from './icons.js';
import { logo } from './logos.js';

/** What to say about an account: `tone` colors the dot. */
export function standing(agent, x, lacking = '') {
  if (lacking) return { tone: 'off', text: lacking };
  if (!x || (!x.signedIn && x.name === agent.name)) return { tone: '', text: 'Checking…' };
  if (!x.signedIn) return { tone: 'off', text: 'Not signed in' };
  return { tone: x.key ? 'warn' : 'on', text: x.key ? `API key · ${x.plan}` : x.plan || 'Signed in' };
}

/** `accounts(agent)` gives `[{ id, x, now }]`, `tools` the row with the version of each command line. */
export function providers({ agents, accounts, tools, chosen, load, signIn, signOut, use, add, remove, openPage, connecting = () => '', lacks = () => false, says = () => '', busy = () => false, install }) {
  let open = chosen().id, shown = '';
  const list = el('div', { className: 'provider-list' }), detail = el('div', { className: 'provider' }), node = el('div', { className: 'providers' }, list, detail), shownNames = new Set();
  const button = (textContent, title, onclick, className = '') => el('button', { type: 'button', textContent, title, onclick, className });

  /** An email or a name is blurred until it is clicked, so that it is not seen on a shared screen. */
  function name(key, x) {
    if (!x.signedIn || x.key) return el('strong', { textContent: x.name });
    const b = el('button', { type: 'button', className: 'private', textContent: x.email || x.name, ariaPressed: String(shownNames.has(key)) });
    const label = () => { b.title = shownNames.has(key) ? 'Click to hide' : 'Click to show'; };
    b.onclick = () => { if (!shownNames.delete(key)) shownNames.add(key); b.ariaPressed = String(shownNames.has(key)); label(); };
    label();
    return b;
  }

  function row(agent, { id, x, now }, several) {
    if (lacks(agent)) return el('div', { className: 'item account' }, el('div', {}, el('strong', { textContent: 'Not installed' }), el('p', { textContent: says(agent) === 'Not installed' ? `Downloads ${agent.name} from its maker and installs it for you.` : says(agent) })), el('span', { className: 'account-buttons' }, Object.assign(button(busy(agent) ? 'Installing…' : 'Install', '', () => install(agent), 'primary'), { disabled: busy(agent) })));
    const checking = standing(agent, x).text === 'Checking…', buttons = [];
    if (!checking) {
      if (agent.warning && connecting()) buttons.push(Object.assign(button(connecting(), '', null), { disabled: true }));
      else if (!x.signedIn) buttons.push(agent.warning ? button('Connect', 'Sets it up once, then opens muse.ai in a window where you sign in', () => signIn(agent, id), 'primary') : button('Sign in', 'Opens the official sign-in in your browser', () => signIn(agent, id), 'primary'));
      else {
        if (several && !now) buttons.push(button('Use', 'For the open conversation and new ones. Other sessions keep their account', () => use(id), 'primary'));
        buttons.push(button(x.key ? 'Use a subscription' : 'Switch account', agent.warning ? 'Opens muse.ai in a window where you sign in' : 'Opens the official sign-in in your browser and replaces this account', () => signIn(agent, id)));
        if (openPage[agent.id]) buttons.push(button(agent.warning ? 'Open muse.ai' : 'Account page', agent.warning ? 'Opens in a window of this app, where you are signed in' : 'Opens in your browser', openPage[agent.id]));
        if (!id && !x.key) buttons.push(button('Sign out', '', () => signOut(agent), 'danger'));
      }
      if (id) buttons.push(button('Remove', 'Signs this account out in this app', () => remove(id), 'danger'));
    }
    return el('div', { className: 'item account' }, el('div', {}, checking ? el('strong', { textContent: 'Checking…' }) : name(`${agent.id}:${id ?? ''}`, x), el('p', { textContent: [x?.signedIn ? x.plan : '', several && now ? 'In use' : ''].filter(Boolean).join(' · ') })), el('span', { className: 'account-buttons' }, ...buttons));
  }

  function draw() {
    load();
    const state = agents.map((agent) => ({ agent, all: accounts(agent) })), key = JSON.stringify([open, connecting(), state.map((s) => [s.all, lacks(s.agent) && says(s.agent)])]);
    if (key === shown) return;
    shown = key;
    const held = node.contains(document.activeElement) ? document.activeElement.textContent : null;
    list.replaceChildren(...state.map(({ agent, all }) => {
      const { tone, text } = standing(agent, all.find((a) => a.now)?.x, lacks(agent) ? (busy(agent) ? 'Installing…' : 'Not installed') : '');
      return el('button', { type: 'button', ariaCurrent: String(agent.id === open), onclick: () => { open = agent.id; draw(); } }, logo(agent.id), el('span', {}, el('strong', { textContent: agent.name }), el('small', {}, el('i', { className: `state ${tone}` }), text)));
    }));
    const { agent, all } = state.find((s) => s.agent.id === open), several = all.length > 1;
    detail.replaceChildren(el('h3', {}, logo(agent.id), agent.name), ...(agent.warning ? [el('p', { className: 'warning' }, icon('warn'), el('span', { textContent: agent.warning }))] : []), ...all.map((a) => row(agent, a, several)),
      ...(agent.id === 'claude' && all.some((a) => a.x?.signedIn) ? [el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: 'Another account' }), el('p', { textContent: 'Conversations, skills and settings are shared between your Claude accounts.' })), button('Add account', 'Opens the official sign-in in your browser', add))] : []),
      tools[agent.id]);
    if (held) [...node.querySelectorAll('button')].find((b) => b.textContent === held)?.focus();
  }
  draw();
  return { node, draw };
}
