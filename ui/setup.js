// The first start: installs the programs of the agents that are missing, one after the other, and shows how far it is.
import { el } from './render.js';
import { logo } from './logos.js';

/** What one line says about its agent. */
export function progress(state, signedIn) {
  if (state === 'waiting') return 'Waiting…';
  if (state === 'installing') return 'Installing…';
  if (state === 'skipped') return 'Not installed';
  if (state?.failed) return state.failed;
  return signedIn ? 'Ready' : 'Installed, not signed in yet';
}

/**
 * `missing()` lists the IDs of agents without a program, `install(id)` installs one, `account(agent)` tells whether someone is signed in,
 * `installed(agent)` is told after each one. `shown(node)` puts the page on the screen. `finished()` is told once nothing is left to do.
 */
export function setup({ agents, missing, install, account, installed, signIn, shown, begin, finished }) {
  const states = new Map(), list = el('div', { className: 'setup-list' }), node = el('div', { className: 'page setup' });
  const button = (textContent, onclick, className = '') => el('button', { type: 'button', textContent, onclick, className });
  let running = false;

  function draw() {
    if (!node.isConnected) return;
    const held = list.contains(document.activeElement) ? document.activeElement.closest('.item')?.dataset.agent : null;
    list.replaceChildren(...agents.map((agent) => {
      const state = states.get(agent.id), signedIn = Boolean(!state && account(agent)?.signedIn);
      const action = state === 'waiting' ? button('Skip', () => { states.set(agent.id, 'skipped'); draw(); })
        : state === 'skipped' ? button('Install', () => queue([agent.id])) : state?.failed ? button('Try again', () => queue([agent.id]))
          : state || signedIn ? null : button(agent.warning ? 'Connect' : 'Sign in', () => signIn(agent));
      const row = el('div', { className: 'item' }, logo(agent.id), el('div', {}, el('strong', { textContent: agent.name }), el('p', { className: state?.failed ? 'bad' : signedIn ? 'good' : '', textContent: progress(state, signedIn) })), ...(state === 'installing' ? [el('span', { className: 'spark' }, el('i'), el('i'), el('i'))] : []), ...(action ? [action] : []));
      row.dataset.agent = agent.id;
      return row;
    }));
    if (held) list.querySelector(`[data-agent="${held}"] button`)?.focus();
  }

  async function queue(ids) {
    ids.forEach((id) => states.set(id, 'waiting'));
    draw();
    if (running) return;
    running = true;
    // Others can be added or skipped while one is being installed.
    for (let next; (next = agents.find((agent) => states.get(agent.id) === 'waiting')); draw()) {
      states.set(next.id, 'installing');
      draw();
      try { await install(next.id); states.delete(next.id); installed(next); } catch (error) { states.set(next.id, { failed: String(error?.message ?? error) }); }
    }
    running = false;
    finished();
  }

  return {
    draw,
    /** Which agents have no program; asked again every time, as the user can install one themselves. */
    async look() {
      const gone = new Set(await missing());
      for (const { id } of agents) if (!gone.has(id)) { if (states.get(id) !== 'installing') states.delete(id); } else if (!states.has(id)) states.set(id, 'skipped');
      return gone;
    },
    lacks: (agent) => states.has(agent.id),
    says: (agent) => (states.has(agent.id) ? progress(states.get(agent.id)) : ''),
    busy: (agent) => ['waiting', 'installing'].includes(states.get(agent.id)),
    install: (agent) => queue([agent.id]),
    open(auto) {
      node.replaceChildren(el('h2', { textContent: 'Setting up your agents' }),
        el('p', { className: 'note', textContent: 'All in One Code works through each agent’s own program. The missing ones are downloaded from their makers and installed for you. This can take a few minutes. Then sign in to those you use; one is enough.' }),
        list, el('div', { className: 'setup-foot' }, button('Choose a project folder', begin, 'primary')));
      shown(node);
      draw();
      if (auto) queue([...states.keys()]);
    },
  };
}
