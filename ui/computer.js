// Computer use: agents operate applications on this computer. Every application needs the user's approval once per session,
// also when the session bypasses permissions.
import { agentOf } from './agents.js';

export const TOOLS = ['windows', 'open_app', 'read', 'screenshot', 'click', 'type_text', 'press_keys', 'scroll'];
export const appName = (file) => file.replace(/\.exe$/i, '');

/** The best match for a name in the Start menu: exact, then beginning, then containing. */
export function findApp(list, wanted) {
  const q = wanted.trim().toLowerCase(), rate = (x) => { const n = x.name.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 9; };
  return q ? list.filter((x) => rate(x) < 9).sort((a, b) => rate(a) - rate(b) || a.name.length - b.name.length)[0] ?? null : null;
}

/** `invoke` reaches the Rust side, `approve(s, app, title)` asks the user, `using(s, app)` shows what is being operated. */
export function computer({ find, invoke, approve, using }) {
  const say = (text, bad = false) => ({ content: [{ type: 'text', text }], ...(bad ? { isError: true } : {}) });
  const run = (tool, args = {}) => invoke('computer_use', { tool, args });
  const allowed = (s, app) => Boolean(s.apps?.has(app.toLowerCase()));
  let line = Promise.resolve();

  async function permit(s, app, title) {
    if (allowed(s, app)) return true;
    if (!await approve(s, appName(app), title)) return false;
    (s.apps ??= new Set()).add(app.toLowerCase());
    return true;
  }

  async function act(s, tool, args) {
    if (tool === 'windows') {
      const list = await run('windows');
      return say(list.length ? `${list.map((w) => `- id ${w.id}: ${appName(w.app)}${w.refusal ? ' (cannot be used)' : allowed(s, w.app) ? `, “${w.title}”` : ' (not approved yet)'}`).join('\n')}\n\nReading or operating a window asks the user the first time.` : 'No windows are open.');
    }
    if (tool === 'open_app') {
      const found = findApp(await run('apps'), String(args.name ?? ''));
      if (!found) return say(`There is no application called “${args.name}” in the Start menu.`, true);
      if (!await approve(s, found.name, null)) return say(`The user did not allow you to use ${found.name}.`, true);
      const { window } = await run('launch', { id: found.id });
      if (!window) return say(`${found.name} was started, but no new window appeared. It may have been open already; use windows.`);
      const about = await invoke('computer_about', { window });
      if (about.refusal) return say(about.refusal, true);
      // The user just approved exactly this application.
      (s.apps ??= new Set()).add(about.app.toLowerCase());
      using(s, appName(about.app));
      return say(`Opened. Window id ${window}: “${about.title}”.`);
    }
    if (!TOOLS.includes(tool)) return say(`Unknown tool: ${tool}`, true);
    const window = Number(args.window);
    if (!Number.isSafeInteger(window)) return say('Give the id of a window from windows.', true);
    const about = await invoke('computer_about', { window });
    if (about.refusal) return say(about.refusal, true);
    if (!await permit(s, about.app, about.title)) return say(`The user did not allow you to use ${appName(about.app)}.`, true);
    using(s, appName(about.app));
    return run(tool, args);
  }

  return {
    /** One action at a time, whichever session asks: there is only one mouse. */
    answer({ caller, tool, args }) {
      const s = find(caller);
      if (!s) return say('This session is not open in All in One Code.', true);
      const turn = s.usedAt, mine = line.catch(() => {}).then(() => (s.halt && turn === s.usedAt ? say('The user stopped you.', true) : act(s, tool, args ?? {})));
      line = mine;
      return mine.catch((e) => say(String(e?.message ?? e), true));
    },
    describe: (s) => `${agentOf(s).name} is using`,
  };
}
