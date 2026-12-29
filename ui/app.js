import { heed as heedMap, saved as savedByMap } from './saving.js';
import { el } from './render.js';
import { icon } from './icons.js';
import { menu, askText, confirmAction, clipboard, dialog, stage } from './ui.js';
import { sidebar, folderName, markOf } from './sidebar.js';
import { split } from './split.js';
import { recovery, visible as visiblePrompt } from './recovery.js';
import { KINDS, markIn, merge, past } from './past.js';
import { turnStore, turnView, reader, fromTools } from './turns.js';
import { schedule, when, TOOLS as SCHEDULE_TOOLS } from './schedule.js';
import { chat } from './chat.js';
import { composer } from './composer.js';
import { mention, isOwnTool } from './match.js';
import { previews, TOOLS as PREVIEW_TOOLS } from './preview.js';
import { team, modeFor, TOOLS as TEAM_TOOLS } from './team.js';
import { computer, TOOLS as COMPUTER_TOOLS } from './computer.js';
import { crossing, unrelay, TOOLS as SESSION_TOOLS } from './crossing.js';
import { changesPanel } from './changes.js';
import { pullWatch } from './pulls.js';
import { card as reviewCard, fixText, parse as parseReview, request as reviewRequest } from './review.js';
import { environment } from './environment.js';
import { fileMenu, linkedFile } from './files.js';
import { messages, quoted } from './messages.js';
import { searchDialog, turnOf } from './search.js';
import { waker, waitTool, TOOLS as WAKE_TOOLS } from './wake.js';
import { monitors } from './monitor.js';
import { environment as envCards, TOOLS as ENV_TOOLS } from './env.js';
import { board } from './board.js';
import { services } from './services.js';
import { selfUpdate } from './selfupdate.js';
import { appTools, TOOLS as APP_TOOLS } from './apptools.js';
import { sharedNotes, TOOLS as NOTE_TOOLS } from './shared.js';
import { workflows } from './workflow.js';
import { language as speaker, TOOLS as LANGUAGE_TOOLS } from './language.js';
import { queueView, showQueue } from './queue.js';
import { spendingPage } from './spending.js';
import { openTurns, verdict, goOnText, stash, naps, heavy, sized, awake as wokenOf } from './comeback.js';
import { veiled } from './keys.js';
import { offered, pick as pickModels, moved as movedTo } from './compare.js';
import { updater } from './updates.js';
import { shortcuts } from './shortcuts.js';
import { page } from './pages.js';
import { rulesPage } from './rules.js';
import { terminals } from './terminal.js';
import { sidePanel } from './side.js';
import { mapped as withLocalPaths, outward, pickPlace, placeKey, placeOf, remedy } from './place.js';
import { taskView } from './taskview.js';
import { AUTO, isAuto, UNPAUSED, track, end, report, describe, resume, wakesItself } from './tasks.js';
import { category } from './summary.js';
import { ownerOf, trackAgent } from './subagents.js';
import { messenger } from './messenger.js';
import { sideChat, RECAP } from './sidechat.js';
import { usageView, usageCard, isReport } from './usage.js';
import { agents, agentOf, agentsOf, otherThan, outOfQuota } from './agents.js';
import { contextOf, sessionOf, limitsOf, codexLimits, freshen, resetText, limitText, connectorsOf, accountOf } from './claude.js';
import { alarm, asksUser } from './alarm.js';
import { dictation, LANGUAGES } from './dictation.js';
import { backdrop } from './backdrop.js';
import { callView } from './call.js';
import { settings, DEFAULTS as PREFERENCES } from './settings.js';
import { providers } from './providers.js';
import { measured, roomOf } from './room.js';
import { assistant, quick } from './assist.js';
import { whatsapp } from './whatsapp.js';
import { sortable, simplenote } from './rail.js';
import { mindmaps } from './mindmap.js';
import { slideshow } from './slides.js';
import { audioDevices } from './audio-devices.js';
import { phoneLine } from './line.js';
import { logo } from './logos.js';
import { setup } from './setup.js';
import { finder } from './find.js';
import { drafts } from './drafts.js';
import { taskManager } from './machine.js';
import { floating } from './windows.js';
import { parseAccount, parseConnectors, parseModels } from './summary.js';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const appWindow = window.__TAURI__.window.getCurrentWindow();
const $ = (id) => document.getElementById(id);
const store = {
  get: (key, fallback) => JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback,
  set: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
};
let zoom = store.get('zoom', 0.8);
for (const node of document.querySelectorAll('[data-icon]')) {
  node.prepend(icon(node.dataset.icon));
  if (node.title && !node.textContent) node.ariaLabel = node.title;
}

const scroll = $('scroll'), input = $('input'), send = $('send'), banner = $('banner');
const sessions = new Map();
// The list of commands can arrive before `new_session` has answered.
const commands = new Map();
let prices = new Map();
const priceOf = (s, model) => (agentOf(s) === agents.devin ? prices.get(model) : undefined);
let current = null;
const folder = () => current?.home ?? store.get('folder', null);
/** Sessions without a project: each has a folder of its own in here, and in the app they belong together. */
const loose = await invoke('loose_root'), isLoose = (cwd) => cwd.toLowerCase().startsWith(`${loose.toLowerCase()}\\`);
/** Copies of the project made for one session: { home, root, branch } by working folder. */
const worktrees = store.get('worktrees', {});
const apart = (cwd) => worktrees[cwd.toLowerCase()];
/** The dictation language. The Indonesian mode also recognizes English words within a sentence. */
function language() { return store.get('dictation-language', 'id-ID'); }
/** Whether speech becomes text on this computer instead of at Google. */
function hearsHere() { return store.get('dictation-local', false); }
/** The agent for new sessions: the one picked last. */
const chosen = () => agents[store.get('agent', 'devin')] ?? agents.devin;

/** The code map for agents: { on, status, error }. */
let codeMap = { on: true, status: 'missing' }, paintCodeMap = () => {};
/** The limits of each agent's plan, the same for all of its sessions. */
const limits = { claude: [], codex: [] };
/** Claude can have more than one account; `null` is the usual one. Everything known about one is kept under this name. */
const accountKey = (agent, account) => (account ? `${agent.id}:${account}` : agent.id);
const limitsKey = (s) => accountKey(agentOf(s), s.account);
const limitsFor = (s) => (agentOf(s).extras ? null : limits[limitsKey(s)] ??= []);
/** Warnings the user closed: when that period ends, by account and limit. Codex names a slightly different second each time. */
const closedLimits = new Map(), endOf = (x) => { const n = typeof x.resets === 'number' ? x.resets : Date.parse(x.resets); return (n < 1e12 ? n * 1000 : n) || 0; };
/** Devin only shows its remaining quota in its own terminal and on its website. */
function plan(s) {
  const mine = s && limitsFor(s);
  if (mine) return { limits: mine.map((x) => ({ ...x, reset: resetText(x.resets) })), link: mine.length ? null : { text: `Plan limits appear after ${agentOf(s).name} answers.`, label: '', url: '' } };
  return { limits: [], link: { text: 'Devin shows your remaining quota on its website:', label: 'open usage', url: 'https://app.devin.ai/settings/usage' } };
}
function setLimits(s, next, key = limitsKey(s), agent = agentOf(s)) {
  limits[key] = next;
  refresh();
}
let focused = true;
const talk = chat({ pick: (s, text) => sendText(s, text), files: { open: (s, path) => select(s).then(() => dock.openFile(path)), save: (path, data) => guard(() => invoke('save_copy', { path, data })), reveal: (path) => guard(() => invoke('reveal', { path })) }, readImage(path) { const home = current?.cwd ?? folder(), full = outward(home, path); return invoke('read_image', { path: /^([a-z]:|[\\/])/i.test(full) ? full : `${home}\\${full.replaceAll('/', '\\')}` }); }, openSession: (mark) => { const s = [...sessions.values()].find((x) => markOf(x) === mark || x.id === mark); if (s) select(s); else guard(() => { throw 'That session is no longer here.'; }); }, scroller: (s) => scrollerOf(s), expanded: () => store.get('view', 'normal') === 'verbose', watched: (s) => Boolean(scrollerOf(s)) && present(), fork, revert, restore, answered: (s) => { if (!s.asks.size) bell.answered(s); refresh(); } });
const preference = (name) => store.get(`notify-${name}`, PREFERENCES[name]);
/** During a call nothing rings, and while the app is hidden from screen sharing its notifications would still be seen. */
const bells = (name) => (name === 'sound' && helping.on()) || (name === 'toast' && (helping.on() || store.get('hide-from-sharing', false))) ? false : preference(name);
// When All in One Code is open but untouched for this long, the user counts as away.
const AWAY = 60_000;
let touched = Date.now();
const present = () => focused && Date.now() - touched < AWAY;
/** The user is just using the conversation of this session, so what happens in it needs no sound. */
const watching = (s) => { const x = front(s); return present() && Date.now() - touched < 8000 && (x === current || x === second) && Boolean(x.log?.isConnected); };
const bell = alarm({ setting: bells, present, watching, failed: (error) => guard(() => { throw error; }) });
// Commands this app runs itself instead of sending them as a message.
const LOCAL = [
  { name: 'recover', description: 'Include a session checkpoint with the next message' },
  { name: 'btw', description: 'Ask a side question without interrupting the work' }, { name: 'recap', description: 'Summarize this session so far, in the side chat' }, { name: 'fork', description: 'Continue from here in a new session' },
  { name: 'revert', description: 'Undo a message, its file changes and everything after it' }, { name: 'usage', description: 'Show context and token usage' },
  { name: 'code-review', description: 'Have an agent look for problems in your changes' }, { name: 'add-dir', description: 'Let the agent work in another folder too' },
];
/** Keys the user pasted: into the project's .env file, and only their names into the message. Null when they changed their mind. */
async function keepKeys({ keys, rest }, whole) {
  const home = current?.home === loose ? current.cwd : folder();
  if (!home) return whole;
  const about = await invoke('env_about', { folder: home, file: '.env', names: keys.map((k) => k.name) }).catch(() => null);
  if (!about) return whole;
  const fields = keys.map((k) => el('input', { value: k.name, ariaLabel: `Name for ${veiled(k.value)}`, spellcheck: false, autocomplete: 'off' }));
  const answer = await dialog((form, done) => {
    const wrong = el('p', { className: 'bad', role: 'alert', hidden: true });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const names = fields.map((f) => f.value.trim());
      wrong.hidden = false;
      if (names.some((n) => !/^[A-Za-z_]\w*$/.test(n)) || new Set(names).size < names.length) { wrong.textContent = 'Give every key a name of its own, with letters, digits and _.'; return; }
      try {
        await invoke('env_save', { folder: home, file: '.env', values: Object.fromEntries(names.map((n, i) => [n, keys[i].value])), ignore: !about.ignored && !about.tracked });
        done([rest, `${names.map((n) => `\`${n}\``).join(', ')} ${names.length === 1 ? 'is' : 'are'} set in \`.env\`.`].filter(Boolean).join('\n\n'));
      } catch (error) { wrong.textContent = String(error); }
    };
    form.append(el('strong', { textContent: keys.length === 1 ? 'Keep this key out of the chat?' : `Keep these ${keys.length} keys out of the chat?` }),
      el('p', { textContent: `${keys.length === 1 ? 'It goes' : 'They go'} into the .env file of ${folderName(home)}. The agent only gets to know the ${keys.length === 1 ? 'name' : 'names'}.${about.tracked ? ' Careful: this .env file is part of the Git repository.' : ''}` }),
      ...keys.map((k, i) => el('div', { className: 'pasted-key' }, fields[i], el('code', { textContent: veiled(k.value) }), ...(about.set.includes(k.name) ? [el('small', { textContent: 'replaces the old one' })] : []))), wrong,
      el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(null) }), el('button', { type: 'button', textContent: 'Paste into the chat', onclick: () => done(whole) }), el('button', { type: 'submit', className: 'primary', textContent: 'Save to .env' })));
  });
  return answer;
}
let unsent = null;
const box = composer({
  input, menu: $('menu'), chips: $('chips'), shown: $('shown-text'), look: $('look'), submit,
  folder: () => current?.cwd, folders: () => current?.folders ?? [], commands: () => { const mine = LOCAL; return [...mine, ...(commands.get(current?.id) ?? []).filter((c) => !mine.some((x) => x.name === c.name))]; },
  changed() { refreshSend(); unsent?.changed(); }, failed: (message) => guard(() => { throw message; }), secure: keepKeys,
  async bulky(text) { if (placeOf(folder() ?? '')?.kind === 'ssh') return null; const path = await invoke('keep_paste', { text }).catch(() => null); return path && { name: `Pasted text, ${text.split('\n').length.toLocaleString('en-US')} lines`, path }; },
  async history() { const s = current; if (!s?.past) return []; const said = (await s.past.read(0, Infinity)).filter((u) => u.sessionUpdate === 'user_message_chunk' && u.content?.type === 'text').map((u) => u.content.text.trim()).filter((x) => x && !isAuto(x) && !x.startsWith('<handoff') && !unrelay(x)); return said.filter((x, i) => x !== said[i + 1]); },
});
unsent = drafts({ store, box });
const journal = recovery({ invoke, store, keyOf: markOf, warn(s, e) {
  if (!s.warnedRecovery) talk.note(s, 'Could not save or read session context. ' + String(e), 'error');
  s.warnedRecovery = true;
} });
/** A session without messages is made anew every time, so what is typed there belongs to its project. */
const draftKey = (s) => (s.empty ? `new:${s.home}` : markOf(s));
for (const name of ['blur', 'pagehide']) window.addEventListener(name, () => unsent.flush());
const aside = stash({ store, box, button: $('stashed'), failed: (message) => guard(() => { throw message; }) });
const devices = audioDevices({ invoke, store, guard, button: $('dictate-source'), restart: () => mic.restart() });
const mic = dictation({
  source: devices.source,
  button: $('dictate'), box: $('box'), canvas: $('wave'), input, updated: () => box.update(), language, local: hearsHere, failed: (message) => guard(() => { throw message; }, () => mic.toggle()), blocked: openMicrophone,
  async agreed(source) {
    if (source.startsWith('output:')) {
      const where = hearsHere() ? 'The selected audio is transcribed on this computer.' : 'Chrome will send the selected audio to Google for transcription.';
      return confirmAction('Transcribe computer audio?', 'All audio playing on the selected output may be included, even from other apps. ' + where, 'Start transcribing', false);
    }
    // Nothing leaves the computer.
    if (hearsHere()) return true;
    if (store.get('dictation-agreed', false)) return true;
    const yes = await confirmAction('Turn on dictation?', 'Google Chrome listens in the background and sends your voice to Google, which returns the text. The microphone is only on while you see the sound wave, and it turns off after 30 seconds of silence.', 'Turn on', false);
    if (yes) store.set('dictation-agreed', true);
    return Boolean(yes);
  },
});
const side = sidebar({ node: $('sessions'), filter: $('agent-filter'), select, beside: (s) => openBeside(s), create: startIn, actions: (s) => actions(s), marked: (name) => new Set(store.get(name, [])), naps: () => store.get('snoozed', {}),
  background: (s) => behind(s),
  openTasks: (s) => guard(async () => { await select(s); taskPage.select(null); dock.open('tasks'); }),
});
/** What the code map was used for, by session: its answers, and the sizes of the files they name. */
const mapUses = new WeakMap(), mapOf = (s) => { if (!mapUses.has(s)) mapUses.set(s, { uses: new Map(), sizes: new Map() }); return mapUses.get(s); };
function mapUsed(s, u) {
  const { uses, sizes } = mapOf(s);
  if (!heedMap(uses, u)) return;
  const files = uses.get(u.toolCallId).files.filter((x) => !sizes.has(x));
  if (files.length) invoke('file_sizes', { cwd: s.cwd, files }).then((all) => { files.forEach((x, i) => sizes.set(x, all[i])); refresh(); }, () => {});
}
const env = environment({ mapSaved: (s) => { const { uses, sizes } = mapOf(s); return savedByMap(uses, sizes); }, node: $('environment'), guard, listConnectors, addFolder, removeFolder, openChanges: () => dock.open('changes'), openConnectors: () => openPage('connectors'),
  openFile: (...args) => dock.openFile(...args), openTask: (s, task) => { dock.open('tasks'); taskPage.select(task); },
  codeMap: () => codeMap, openSettings: () => openSettings(), plan, openUsage: () => dock.open('usage'),
  saved: (s) => same(s, startOptions(s.home, agentOf(s))), save: (s) => store.set('saved', { ...store.get('saved', {}), [savedKey(s.home, agentOf(s))]: keepable(s) }), handOff, kill, waits: (s) => awake.list(s), shares: (s) => shares() && placeOf(s.cwd)?.kind !== 'ssh',
});
const changesNode = el('div', { className: 'changes' }), taskPage = taskView({ kill, post: { can: (...x) => post.can(...x), waits: (...x) => post.waits(...x), send: (...x) => post.send(...x), again: (...x) => post.again(...x), drop: (...x) => post.drop(...x) }, nameOf: (s) => agentOf(s).name, waits: (s) => awake.list(s) }), usagePage = usageView({ ask: report1, plan });
// Made early, because the title bar already asks it for chapters.
const notes = messages({
  store, keyOf: markOf, guard, fork, textOf: (s, node) => textIn(s, node), nameOf: (s) => agentOf(s).name, changed: () => draw(), attach: (x) => box.addQuote(x),
  sessionAt: (node) => [...sessions.values()].find((s) => !s.helperOf && s.log?.contains(node)),
  stepOf: (s, node) => (s.link ? null : stepOf(messageOf(node))),
  async reach(s, n) { while (s.hidden && s.hidden >= n) { const was = s.hidden; await older(s); if (s.hidden === was) await new Promise((r) => setTimeout(r, 50)); } },
});
const sidePage = sideChat({ talk, view: subview, send: askAside });
/** Devin streams its answer; Claude answers all at once and does not remember earlier questions. */
async function askAside(s, text) {
  await prepare(s);
  if (agentOf(s) === agents.devin) return invoke('prompt', { session: s.id, blocks: [{ type: 'text', text }], side: true });
  const side = s.side, history = side.history ??= [];
  const { response } = await invoke('claude_control', { session: s.id, request: { subtype: 'side_question', question: text, history } });
  if (!response) throw `${agentOf(s).name} had no answer. Try again, or ask in the main chat.`;
  history.push({ question: text, response });
  talk.stream(side, 'agent', { type: 'text', text: response });
}
const changes = changesPanel({ review: () => current?.review ?? null, reviewers: () => { const now = current ? agentOf(current) : agents.devin; return [now, ...Object.values(agents).filter((a) => a !== now)].map((a) => ({ id: a.id, name: a.name, now: a === now })); }, startReview: (id) => { if (current) startReview(current, agents[id]); }, findingActions: { fix: fixFindings, change: findingsChanged }, pullMenu, fixing: (pr) => Boolean(current && watcher.fixing(markOf(current), pr.number)), created: (url) => { if (current) ownPull(current, url); }, openFile: (path) => dock.openFile(path), mention: (path) => { if (current) box.insert(`${mention(path)} `); }, panel: changesNode, visible: () => dock.showing('changes'), folder: () => current?.cwd, guard, title: () => (current && !current.empty ? current.title : ''), agent: () => agentOf(current).name, busy: () => Boolean(current?.busy),
  send: (text) => { const s = current; if (!s) return; guard(async () => { await prepare(s); const message = { text, blocks: [{ type: 'text', text }] }; if (s.busy) s.queue.push(message); else deliver(s, message); refresh(); }); }, found: (git) => { env.setGit(git); env.draw(current); } });
function suggestions() { return store.get('suggestions', true); }
function teamwork() { return store.get('teamwork', true); }
/** The session the user sees: a helper session is represented by the one that asked for it. */
const front = (s) => s.helperOf ?? s;
const helpers = {
  async create(s, agent) {
    const made = await invoke('new_session', { cwd: s.cwd, agent: agent.id, helper: true });
    const x = session(made.sessionId, s.cwd);
    // Noted, so the session is deleted when the app opens again if there was no chance to do it now.
    store.set('helpers', [...store.get('helpers', []), x.id]);
    Object.assign(x, { helperOf: s, options: made.configOptions ?? [], ready: true, title: `Helper for ${s.title}` });
    await applyOptions(x, startOptions(s.home, agent).filter((o) => o.id !== 'mode'));
    if (agent.extras && s.folders.length) await setFolders(x, s.folders, [], true);
    return x;
  },
  async run(x, kind, text) {
    await prepare(x);
    await applyOptions(x, [{ id: 'mode', currentValue: modeFor(agentOf(x), kind) }]);
    const before = new Set(x.tools.keys());
    talk.user(x, { text });
    x.running++;
    x.lastText = '';
    talk.begin(x);
    let reason;
    try { reason = (await invoke('prompt', { session: x.id, blocks: [{ type: 'text', text }], side: false, link: null })).stopReason; } finally { x.running--; talk.finish(x); if (current === x.helperOf) { changes.soon(); dock.reload(); } }
    if (STOP[reason]) throw STOP[reason];
    const files = [...x.tools].filter(([id, t]) => !before.has(id) && t.data.status === 'completed').flatMap(([, t]) => (t.data.content ?? []).filter((c) => c.type === 'diff').map((c) => c.path));
    return { reply: x.lastText.trim(), files: [...new Set(files)] };
  },
  cancel(x) { for (const id of x.asking ?? []) x.helperOf.asks.get(id)?.(null); invoke('cancel', { session: x.id }).catch(() => {}); },
};
/** In Bypass mode the user chose not to be asked about anything. */
const unasked = (s) => /^bypass/.test(s.options.find((o) => o.id === 'mode')?.currentValue);
/** Goes on without asking in Bypass mode; the conversation still tells the user. */
const silently = (s, text) => { if (!s || !unasked(s)) return false; talk.note(s, text); return true; };
const crew = team({
  ...helpers,
  find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; },
  async allow(s, other) {
    if (s.teamAllowed?.has(other.id)) return true;
    s.teamAllowed ??= new Set();
    const yes = () => { s.teamAllowed.add(other.id); return true; };
    const me = agentOf(s).name;
    if (silently(s, `${me} asks ${other.name} for help. ${other.name} uses its own quota.`)) return yes();
    bell.needsUser(s, `${me} wants help from ${other.name}`, s.title);
    const allowed = await confirmAction(`Let ${me} work with ${other.name}?`, `${me} can ask ${other.name} questions and give it tasks in this project for the rest of this session. ${other.name} uses its own quota. You still approve commands as usual.${other.warning ? ` ${other.warning}` : ''}`, 'Allow', false).finally(() => bell.answered(s));
    return allowed ? yes() : false;
  },
  changed: refresh, within: store.get('team-within', undefined),
});
function crossed() { return store.get('crossing', true); }
function shares() { return store.get('shared-notes', true); }
const links = crossing({
  limited: (s) => autoLimit(s) !== Infinity,
  sessions: () => [...sessions.values()].filter((s) => !s.helperOf && !s.empty && !s.outside && !marked('archived', s)),
  find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; }, unasked,
  async updates(s, n) { await prepare(s); return s.past ? s.past.read(Math.max(0, s.past.count - n + 1), Infinity) : []; },
  async allow(s, to, what) {
    const me = agentOf(s).name, risky = what === 'send' && unasked(to);
    bell.needsUser(s, `${me} wants to ${what === 'read' ? 'read' : 'message'} another session`, to.title);
    return confirmAction(what === 'read' ? `Let ${me} read “${to.title}”?` : `Let ${me} send messages to “${to.title}”?`, what === 'read' ? `It is a session in another project, ${folderName(to.home)}. This applies until you close the app.` : `${agentOf(to).name} answers there with its own quota${risky ? '. That session bypasses permissions, so whatever it is told to do runs without asking you' : ' and that session’s permissions'}. This applies until you close the app.`, 'Allow', risky).finally(() => bell.answered(s));
  },
  async deliver(s, message) { await prepare(s); if (s.busy) s.queue.push(message); else deliver(s, message); refresh(); },
  suggested(s, task) {
    const start = (tree) => (over) => guard(async () => { const made = await spawn(s, task, tree); over('Started in its own session'); talk.offer(s, `“${task.title}” is running in its own session.`, 'Open', () => select(made)); });
    const here = (over) => guard(async () => { await prepare(s); over('Doing it here'); const message = { text: task.message, blocks: [{ type: 'text', text: task.message }] }; if (s.busy) s.queue.push(message); else deliver(s, message); refresh(); });
    talk.suggestion(s, task, [['Dismiss', (over) => over('Dismissed')], ['Do it here', here], ['Start in a worktree', start(true)], ['Start session', start(false), true]]);
  },
});
/** A new session in the background, with the same agent and choices as the one it comes from. */
async function spawn(s, { title, message }, tree) {
  const agent = agentOf(s), cwd = tree ? await newTree(s.home, title) : s.home, made = await create(cwd, agent);
  await applyOptions(made, keepable(s));
  Object.assign(made, { title, named: true });
  deliver(made, { text: message, blocks: [{ type: 'text', text: message }] }).then(() => { if (!made.link) invoke('rename_session', { session: made.id, title }).catch(() => {}); });
  return made;
}
/** The message in the box goes to several models at once, each in a worktree of its own. */
async function compareModels() {
  const s = current, home = s?.home ?? folder();
  if (!home) return;
  await guard(async () => {
    if (box.isEmpty()) throw 'Write the message first, then choose the models it goes to.';
    if (placeOf(home)) throw 'This only works in projects on this computer.';
    const message = await box.read(), chosen = await pickModels(offered(agents, store.get('offers', {}), (agent, value) => agent === agents.devin && prices.get(value)?.free), message.text || 'the attachment');
    if (!chosen) return;
    box.clear();
    const mode = s && s.options.find((o) => o.id === 'mode')?.currentValue, words = (message.text || 'Attachment').replace(/\s+/g, ' ').slice(0, 60), failed = [];
    if (s) talk.note(s, `Sending to ${chosen.map((x) => x.name).join(', ')}. Each one gets a copy of the project, which can take a moment.`);
    // One after the other, because Git makes one copy at a time.
    for (const { agent, value, name } of chosen) {
      try {
        const cwd = await newTree(home, `${name} ${words}`), made = await create(cwd, agent), title = `${name}: ${words}`;
        await applyOptions(made, [{ id: 'model', currentValue: value }, ...(mode && s && agentOf(s) === agent && !/^bypass/.test(mode) ? [{ id: 'mode', currentValue: mode }] : [])]);
        Object.assign(made, { title, named: true });
        deliver(made, { ...message, blocks: movedTo(message.blocks, home, cwd) }).then(() => { if (!made.link) invoke('rename_session', { session: made.id, title }).catch(() => {}); });
      } catch (error) { failed.push(`${name}: ${error?.message ?? error}`); }
    }
    refresh();
    $('board').click();
    // Nothing the user wrote gets lost.
    if (failed.length === chosen.length) box.insert(message.text);
    if (failed.length) throw `Not started. ${failed.join(' ')}`;
  });
}
function operates() { return store.get('computer', false); }
let usingTimer = null;
const desk = computer({
  invoke, find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; },
  async approve(s, app, title) {
    const me = agentOf(s).name;
    if (silently(s, `${me} uses ${app}. Press Stop to end it.`)) return true;
    bell.needsUser(s, `${me} wants to use ${app}`, title ?? s.title);
    return confirmAction(`Let ${me} use ${app}?`, [title ? `It can then see the window “${title}” and others of this application, and press, type and scroll in them. This applies to this session.` : `It opens ${app}, and can then see its windows, and press, type and scroll in them. This applies to this session.`, 'What it sees is sent to the model. While you use the mouse or keyboard yourself, it waits.'], 'Allow', false).finally(() => bell.answered(s));
  },
  using(s, app) {
    $('using').hidden = false;
    $('using').querySelector('span').textContent = app;
    $('using').title = `${agentOf(s).name} is using ${app}. Click to stop it`;
    $('using').onclick = () => { stop(s); $('using').hidden = true; };
    clearTimeout(usingTimer);
    usingTimer = setTimeout(() => { $('using').hidden = true; }, 20_000);
  },
});
function agentPreview() { return store.get('agent-preview', true); }
function verifies() { return store.get('verify', true); }
const tellPreview = () => invoke('preview_for_agents', { on: agentPreview(), verify: verifies() });
const browser = previews({
  /** The command comes from a file in the project, which an agent can write itself, so it is asked once per command. */
  async approveRun(cwd, command) {
    const key = `${cwd.toLowerCase()}|${command}`, known = store.get('servers-allowed', []), s = [...sessions.values()].find((x) => x.busy && x.cwd.toLowerCase() === cwd.toLowerCase()) ?? current;
    if (known.includes(key) || (s && unasked(s))) return true;
    const who = s ? agentOf(s).name : 'the agent';
    if (s) bell.needsUser(s, `${who} wants to start the dev server`, command);
    const yes = await confirmAction(`Let ${who} start the dev server?`, ['It runs in the background until you stop it or close the app. You are asked again if the command changes.', el('pre', { textContent: command })], 'Allow', false).finally(() => { if (s) bell.answered(s); });
    if (yes) store.set('servers-allowed', [...store.get('servers-allowed', []), key].slice(-100));
    return Boolean(yes);
  },
  guard, folder: () => current?.cwd, toChat: (text) => { if (current) box.insert(text); }, addImage: (image) => { if (current) box.addImage(image); }, openUrl: (url) => invoke('open_url', { url }),
  reveal: (cwd) => { if (current?.cwd.toLowerCase() === cwd.toLowerCase()) dock.open('preview'); },
  approve(key, host) {
    const s = [...sessions.values()].find((x) => x.busy && x.cwd.toLowerCase() === key) ?? current, who = s ? agentOf(s).name : 'The agent';
    if (s?.busy && silently(s, `${who} opens ${host} in the Preview panel.`)) return true;
    if (s) bell.needsUser(s, `${who} wants to open a website`, host);
    return confirmAction(`Let ${who} use ${host}?`, `${who} can then open this site in the Preview panel, read it, click and type there. The preview has its own profile, so you are not signed in to anything unless you signed in there.`, 'Allow', false).finally(() => { if (s) bell.answered(s); });
  },
});
// Closing the window is only held back while there are unsaved edits.
let holding = null, unsavedNames = [];
function holdWindow(names) {
  unsavedNames = names;
  if (Boolean(names.length) === Boolean(holding)) return;
  if (names.length) holding = appWindow.onCloseRequested(async (e) => {
    if (unsavedNames.length && !await confirmAction('Close without saving?', `Not saved yet: ${unsavedNames.join(', ')}`, 'Close without saving')) e.preventDefault();
  });
  else { holding.then((off) => off()); holding = null; }
}
// ---- The call assistant ----

/** Its conversation is not a session of the user: `thoughts` holds who listens to it, by session. */
const thoughts = new Map(), drafting = new Set(), triedTools = new Set();
async function think(id, model, draft = false) {
  const agent = agents[id], cwd = await invoke('loose_folder'), made = await invoke('new_session', { cwd, agent: id, helper: true, textOnly: true }), x = { id: made.sessionId, options: made.configOptions ?? [] };
  store.set('helpers', [...store.get('helpers', []), x.id]);
  thoughts.set(x.id, () => {});
  if (draft) drafting.add(x.id);
  if (model) await applyOptions(x, [{ id: 'model', currentValue: model }, { id: 'thought_level', currentValue: 'low' }]);
  return {
    async ask(text, onText) {
      thoughts.set(x.id, onText);
      try {
        const { stopReason } = await invoke('prompt', { session: x.id, blocks: [{ type: 'text', text }], side: false, link: null });
        if (drafting.has(x.id) && (triedTools.has(x.id) || stopReason !== 'end_turn')) throw Error('The agent did not finish a text-only reply.');
      } finally { if (thoughts.has(x.id)) thoughts.set(x.id, () => {}); }
    },
    cancel: () => invoke('cancel', { session: x.id }).catch(() => {}),
    async close() {
      thoughts.delete(x.id);
      drafting.delete(x.id);
      triedTools.delete(x.id);
      await invoke('cancel', { session: x.id }).catch(() => {});
      await invoke('delete_session', { session: x.id }).then(() => store.set('helpers', store.get('helpers', []).filter((y) => y !== x.id)), () => {});
      invoke('loose_drop', { folder: cwd }).catch(() => {});
    },
  };
}
async function hideFromSharing(on) { store.set('hide-from-sharing', on); const works = await invoke('hide_from_sharing', { on }); refresh(); return works; }
const helping = assistant({
  profile: () => store.get('assist', {}), save: (p) => store.set('assist', p), agents: [agents.claude, agents.codex, agents.devin], offers: () => store.get('offers', {}), free: (agent, model) => (agent === 'devin' ? prices.get(model)?.free : undefined), invoke, Channel: window.__TAURI__.core.Channel, guard, think,
  hiding: { on: () => store.get('hide-from-sharing', false), set: hideFromSharing }, busy: () => callPage.on(), changed: () => refresh(), pickFile: async () => (await invoke('pick_files'))[0], reveal: (path) => invoke('reveal', { path }),
  open(node, closed) { const win = floating({ title: 'Assistant', node, size: [480, 640], ready() {}, zoom: () => zoom, closed }); setTimeout(() => invoke('keep_on_top', { label: win.label }).catch(() => {}), 300); return win; },
});
// ---- WhatsApp ----

const telephone = phoneLine({ volumes: { get: () => store.get('call-volume', {}), set: (x) => store.set('call-volume', x) }, node: $('call-bar'), devices, invoke, listen, guard, bell, face: (chat, name) => talks.face(chat, name) });
const talks = whatsapp({
  call: (chat) => telephone.call(chat),
  hearing: () => ({ lang: language(), local: hearsHere() }), microphone: () => devices.input(), channel: (run) => { const c = new window.__TAURI__.core.Channel(); c.onmessage = run; return c; },
  changed: (now) => { Object.assign(rail, now); whichPage(); },
  invoke, listen, guard, agents: () => [agents.claude, agents.codex, agents.devin, agents.muse], chosen, find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; }, note: (s, text) => talk.note(s, text),
  think: (id) => think(id, quick(store.get('offers', {})[id]?.model ?? []), true), pickFiles: () => invoke('pick_files'), reveal: (path) => invoke('reveal', { path }), openUrl: (url) => guard(() => invoke('open_url', { url })), shown: (node) => { scroll.replaceChildren(node); scroll.scrollTop = 0; },
  async permit(s, what, details) {
    const me = agentOf(s).name;
    if (silently(s, `${me}: ${what}`)) return true;
    bell.needsUser(s, `${me} wants to ${what}`, details);
    return confirmAction(`Let ${me} ${what}?`, details ? [el('pre', { textContent: details })] : 'It is done in your name.', 'Allow', false).finally(() => bell.answered(s));
  },
  watches: {
    owner: (s) => sessions.get(s.id) === s && !s.helperOf ? agentOf(s) : null,
    offer: (...args) => talk.offer(...args), changed: refresh,
    alert: (s, title, text) => { talk.note(s, title + ' - ' + text); bell.needsUser(s, title, text); },
    async approve(s, label, details) {
      const title = 'Let ' + agentOf(s).name + ' start this ' + label + '?';
      bell.needsUser(s, title, s.title);
      return confirmAction(title, [el('pre', { textContent: details })], 'Start watcher', false).finally(() => bell.answered(s));
    },
  },
  heard(m) {
    const wish = store.get('whatsapp-notify', 'direct');
    if ((m.open && present()) || m.muted || wish === 'off' || (m.group && wish !== 'all')) return;
    bell.finished({ id: 'whatsapp' }, m.group ? `${m.from} in ${m.name}` : m.name, m.brief);
  },
});
const finding = finder({
  node: $('find-bar'), session: () => (current && !current.empty && !onPage() ? current : null), closed: () => input.focus(),
  show: (s, hit, words) => notes.show(s, hit.n, hit, words),
});
$('find').onclick = () => { if (onPage()) closePage(); finding.open(); };
const jotter = simplenote({ invoke, guard, zoom: () => zoom, openUrl: (url) => guard(() => invoke('open_url', { url })), shown: (node) => { scroll.replaceChildren(node); scroll.scrollTop = 0; } });
const maps = mindmaps({ invoke, guard, shown: (node) => { scroll.replaceChildren(node); scroll.scrollTop = 0; }, full: (on) => { if (!store.get('present-in-window', false)) appWindow.setFullscreen(on).catch(() => {}); }, ask: (text) => { closePage(); if (current) { box.insert(text); input.focus(); } } });
const decks = slideshow({ invoke, guard, shown: (node) => { scroll.replaceChildren(node); scroll.scrollTop = 0; }, full: (on) => { if (!store.get('present-in-window', false)) appWindow.setFullscreen(on).catch(() => {}); }, ask: (text) => { closePage(); if (current) { box.insert(text); input.focus(); } }, pickFiles: () => invoke('pick_files') });
const manager = taskManager({ invoke, guard, confirm: confirmAction, reveal: (path) => invoke('reveal', { path }), shown: (node) => { scroll.replaceChildren(node); scroll.scrollTop = 0; } });
/** The bar at the right edge: WhatsApp once it is linked, with what waits there unread, the task manager and the call assistant. */
const rail = { linked: false, on: false, unread: 0 };
function drawRail() {
  const b = $('rail-whatsapp'), { linked, on, unread } = rail, text = `WhatsApp${unread ? `, ${unread} unread` : ''}${on ? '' : ', not connected'}`;
  b.hidden = !linked;
  for (const [id, page] of [['open-machine', '.machine'], ['open-assist', '.assist-page'], ['open-note', '.simplenote'], ['open-mindmap', '.mindmap:not(.slides)'], ['open-slides', '.slides']]) $(id).ariaPressed = String(Boolean(scroll.querySelector(`:scope > .page${page}`)));
  b.title = b.ariaLabel = text;
  b.classList.toggle('faint', !on);
  b.ariaPressed = String(Boolean(scroll.querySelector(':scope > .page.wa')));
  b.dataset.unread = !unread ? '' : unread > 99 ? '99+' : unread;
}
$('rail-whatsapp').onclick = () => (scroll.querySelector(':scope > .page.wa') ? closePage() : guard(() => talks.open()));
const openMuse = () => guard(() => invoke('muse_window'));
$('open-muse').append(logo('muse'));
$('open-muse').onclick = openMuse;
function openAssist() { scroll.replaceChildren(helping.show()); scroll.scrollTop = 0; }
$('open-assist').onclick = () => (scroll.querySelector(':scope > .assist-page') ? closePage() : openAssist());
$('open-machine').onclick = () => (manager.on() ? closePage() : manager.open());
manager.hint($('open-machine'));
$('open-mindmap').onclick = () => (maps.on() ? closePage() : guard(() => maps.open()));
$('open-slides').onclick = () => (decks.on() ? closePage() : guard(() => decks.open()));
$('open-note').onclick = () => (jotter.on() ? closePage() : jotter.open());
sortable($('rail'), { get: () => store.get('rail-order', []), set: (order) => store.set('rail-order', order) });
const callPage = callView({ language, languageName: () => LANGUAGES.find(([id]) => id === language())?.[1] ?? language(), guard, attach: (path) => { if (current) box.addPaths([path]); }, reveal: (path) => invoke('reveal', { path }), changed: () => { queueMicrotask(() => { $('calling').hidden = !callPage.on(); }); } });
const dock = sidePanel({
  preview: (cwd) => browser.tab(cwd),
  node: $('side'), views: { changes: { node: changesNode, refresh: () => changes.refresh() }, tasks: { node: taskPage.node, refresh: () => taskPage.draw(current) }, side: { node: sidePage.node, refresh: () => { sidePage.draw(current); sidePage.focus(); } }, usage: { node: usagePage.node, refresh: () => usagePage.refresh(current) }, call: { node: callPage.node, refresh: () => callPage.refresh() } }, folder: () => current?.cwd, guard,
  saved: () => changes.soon(), unsaved: (names) => holdWindow(names),
  mention: (path) => { if (current) box.insert(`${mention(path)} `); }, openTerminal: () => shells.toggle(true),
  shown: () => panel('side'), hide: () => panel(null), emptied: () => panel('environment'), attach: (doc) => equip(doc), zoom: () => zoom,
});
// Without a session the terminal opens in the home folder, so signing in need not wait for a project folder.
const home = await window.__TAURI__.path.homeDir();
const shells = terminals({
  // Without a session the terminal opens at home, or in the remote folder that could not be opened.
  panel: $('terminal'), guard, folder: () => current?.cwd ?? (placeOf(store.get('folder', null)) ? store.get('folder', null) : home), addToChat: (text) => { if (current) box.insert(text); }, openUrl: (url) => guard(() => invoke('open_url', { url })),
  visible: (shown) => { $('toggle-terminal').ariaPressed = String(shown); },
});

// ---- Sessions ----

/** Which Claude account a session uses; known before the session itself is. */
const accountOfSession = new Map();
function session(id, cwd) {
  let s = sessions.get(id);
  if (!s) {
    s = { id, cwd, account: accountOfSession.get(id) ?? null, title: '', updatedAt: null, ready: false, loading: null, running: 0, lastText: '', get busy() { return this.running > 0; }, get home() { return isLoose(this.cwd) ? loose : apart(this.cwd)?.home ?? this.cwd; }, get branch() { return apart(this.cwd)?.branch ?? null; }, apart: false, empty: false, unread: false, queue: [], tasks: new Map(), agents: new Map(), folders: [], steps: [], side: null, capture: null, approved: null, auto: false, autoTurns: 0, finished: [], timer: null, options: [], usage: null, past: null, kept: new Map(), outputs: new Set(), hidden: 0, seenAt: Date.now() };
    talk.reset(s);
    sessions.set(id, s);
  }
  return s;
}

// Sessions created but not used yet, so that Devin's list does not fill up with empty ones.
const unused = {
  all: () => store.get('unused', []),
  add: (id) => store.set('unused', [...unused.all(), id]),
  remove: (id) => store.set('unused', unused.all().filter((x) => x !== id)),
};

let listed = false, awayKey = '';
function rememberAway() {
  if (!listed) return;
  const list = [...sessions.values()].filter((s) => placeOf(s.cwd) && agentOf(s) === agents.devin && !s.link && !s.empty && !s.helperOf).map((s) => ({ id: s.id, cwd: s.cwd, title: s.title, updatedAt: s.updatedAt, folders: s.folders })), key = JSON.stringify(list);
  if (key !== awayKey) { awayKey = key; store.set('away', list); }
}
/** Sessions Devin already has in a place, once per place. */
const visited = new Set();
async function visit(cwd) {
  const key = placeKey(cwd);
  if (!key || visited.has(key)) return;
  visited.add(key);
  try {
    const inside = new Set([...sessions.values()].flatMap((s) => Object.values(s.link?.parts ?? {})));
    for (const info of await invoke('list_sessions', { place: cwd })) if (!inside.has(info.sessionId) && !sessions.has(info.sessionId) && info._meta?.['cognition.ai/hasUserMessages'] !== false) Object.assign(session(info.sessionId, info.cwd), { title: info.title ?? '', updatedAt: info.updatedAt, folders: info.additionalDirectories ?? [] });
    refresh();
  } catch { visited.delete(key); }
}

async function loadList() {
  // Combined sessions first, so the agent sessions inside them do not appear twice.
  const inside = new Set();
  for (const info of await invoke('list_links')) {
    for (const id of Object.values(info.parts)) inside.add(id);
    Object.assign(session(info.parts[info.active], info.cwd), { title: info.title, updatedAt: info.updatedAt, folders: info.folders ?? [], link: info });
  }
  // Helper sessions from an earlier run: not shown, and deleted. Claude's are deleted by its own record.
  for (const id of store.get('helpers', [])) { inside.add(id); if (!/^(claude|codex|muse):/.test(id)) invoke('delete_session', { session: id }).catch(() => {}); }
  store.set('helpers', []);
  // A failure of one agent must not hide the sessions of the other.
  const claude = invoke('list_claude_sessions').then((list) => {
    for (const info of list) if (!inside.has(info.sessionId)) Object.assign(session(info.sessionId, info.cwd), { title: info.title, updatedAt: info.updatedAt, folders: info.additionalDirectories ?? [], account: info.account ?? null });
    // Those that continue in a combined session.
    for (const info of list) if (inside.has(info.sessionId) && sessions.has(info.sessionId)) sessions.get(info.sessionId).account = info.account ?? null;
    refresh();
  });
  const codex = invoke('list_codex_sessions').then((list) => {
    for (const info of list) if (!inside.has(info.sessionId)) Object.assign(session(info.sessionId, info.cwd), { title: info.title, updatedAt: info.updatedAt, folders: info.additionalDirectories ?? [] });
  });
  const muse = invoke('list_muse_sessions').then((list) => {
    for (const info of list) if (!inside.has(info.sessionId)) Object.assign(session(info.sessionId, info.cwd), { title: info.title, updatedAt: info.updatedAt, folders: info.additionalDirectories ?? [] });
  });
  // Sessions of Devin on other computers are only asked for once that computer is used. Until then this list remembers them.
  for (const info of store.get('away', [])) if (!inside.has(info.id)) { invoke('session_home', { session: info.id, cwd: info.cwd }); Object.assign(session(info.id, info.cwd), { title: info.title, updatedAt: info.updatedAt, folders: info.folders ?? [] }); }
  for (const s of sessions.values()) if (s.link && placeOf(s.cwd)) for (const id of Object.values(s.link.parts)) invoke('session_home', { session: id, cwd: s.cwd });
  listed = true;
  const stale = unused.all();
  const devin = invoke('list_sessions').then(async (list) => {
    for (const info of list) {
      if (inside.has(info.sessionId)) continue;
      const used = info._meta?.['cognition.ai/hasUserMessages'] !== false;
      if (used) Object.assign(session(info.sessionId, info.cwd), { title: info.title ?? '', updatedAt: info.updatedAt, folders: info.additionalDirectories ?? [] });
      else if (stale.includes(info.sessionId) && !sessions.has(info.sessionId)) await invoke('delete_session', { session: info.sessionId });
    }
    for (const id of stale) if (!sessions.has(id)) unused.remove(id);
  });
  for (const result of await Promise.allSettled([claude, codex, muse, devin])) if (result.status === 'rejected') throw result.reason;
}

// Sessions from Claude Desktop and the terminal. Their content is only read when opened, and becomes this app's when continued.
let outside = { on: store.get('outside', true), status: 'loading', count: 0 }, paintOutside = () => {}, outsideAt = 0;
function setOutsideState(next) { outside = { ...outside, ...next }; paintOutside(); }
async function loadOutside() {
  if (!outside.on) return;
  outsideAt = Date.now();
  setOutsideState({ status: 'loading' });
  try {
    const list = await invoke('list_outside');
    if (!outside.on) return;
    const found = new Set();
    for (const { sessionId, cwd, title, updatedAt } of list) {
      if (sessions.has(sessionId) && !sessions.get(sessionId).outside) continue;
      const s = session(sessionId, cwd);
      found.add(s);
      // The conversation has grown where it came from.
      if (s.ready && !scrollerOf(s) && updatedAt > s.updatedAt) s.ready = false;
      Object.assign(s, { title, updatedAt, outside: true });
    }
    for (const s of sessions.values()) if (s.outside && !scrollerOf(s) && !found.has(s)) sessions.delete(s.id);
    setOutsideState({ status: 'ready', count: found.size });
  } catch (error) { setOutsideState({ status: 'failed', error: String(error) }); }
  refresh();
}
function setOutside(on) {
  store.set('outside', on);
  setOutsideState({ on });
  if (on) return loadOutside();
  for (const s of sessions.values()) if (s.outside && !scrollerOf(s)) sessions.delete(s.id);
  refresh();
}

async function remove(s) {
  if (s === second) closeBeside();
  if (s.helper) { const x = s.helper; s.helper = null; await remove(x).catch(() => {}); }
  awake.stop(s);
  const gone = s.link ? await invoke('delete_link', { link: s.link.id }) : await invoke('delete_session', { session: s.id });
  for (const name of ['pinned', 'archived']) if (marked(name, s)) setMark(name, s, false);
  await s.closing;
  await journal.forget(s).catch((e) => talk.note(s, String(e), 'error'));
  notes.drop(markOf(s));
  if (!s.empty) unsent.drop(markOf(s));
  for (const room of turnsOf.drop(markOf(s))) await invoke('turn_forget', { cwd: s.cwd, session: room }).catch(() => {});
  sessions.delete(s.id);
  // Only when nothing is in it.
  if (isLoose(s.cwd)) invoke('loose_drop', { folder: s.cwd }).catch(() => {});
  commands.delete(s.id);
  unused.remove(s.id);
  if (s.helperOf) store.set('helpers', store.get('helpers', []).filter((id) => id !== s.id));
  return gone?.left ?? null;
}

/** The choices a new session starts with: those saved for this folder, or the defaults. */
const savedKey = (cwd, agent) => (agent === agents.devin ? '' : `${agent.id}|`) + cwd.toLowerCase();
const startOptions = (cwd, agent) => store.get('saved', {})[savedKey(cwd, agent)] ?? agent.defaults;
// Bypass and paid speed are left out on purpose, so they are always turned on knowingly.
const keepable = (s) => ['mode', 'model', 'thought_level'].flatMap((id) => s.options.filter((o) => o.id === id && !/^bypass/.test(o.currentValue)).map((o) => ({ id, currentValue: o.currentValue })));
const same = (s, wanted) => {
  const start = new Map(wanted.map((o) => [o.id, o.currentValue]));
  return keepable(s).every((o) => (start.get(o.id) ?? (o.id === 'mode' ? agentOf(s).startMode : o.id === 'thought_level' && !agentOf(s).extras ? 'default' : o.currentValue)) === o.currentValue);
};

/** The last models and modes each agent offered, for forms that have no session. */
function learn(agent, options) {
  const list = (id) => (options.find((o) => o.id === id) ? choices(options.find((o) => o.id === id)).map((c) => [c.value, c.name]) : []);
  store.set('offers', { ...store.get('offers', {}), [agent.id]: { model: list('model'), mode: list('mode').filter(([v]) => !/^bypass/.test(v)) } });
}

async function create(cwd, agent) {
  const made = await invoke('new_session', { cwd, agent: agent.id });
  const s = session(made.sessionId, cwd);
  Object.assign(s, { empty: true, options: made.configOptions ?? [] });
  learn(agent, s.options);
  unused.add(s.id);
  await applyOptions(s, startOptions(cwd, agent));
  s.ready = true;
  return s;
}

/** The agent a new session is being prepared with, or `null`. */
let starting = null;
/** A new session in `cwd`; an empty one already open in that folder is used again. */
/** Counts new sessions: when another agent is chosen while one is still being made, only the last choice counts. */
let starts = 0;
function startIn(cwd, agent = chosen(), { keepPage = false } = {}) {
  if (!cwd) return pickFolder();
  if (current?.empty && (current.cwd === cwd || (cwd === loose && current.home === loose)) && agentOf(current) === agent) { if (!scroll.contains(current.log)) show(current); return input.focus(); }
  // The message box can already be typed in while the session is being prepared.
  starting = agent;
  const mine = ++starts;
  return guard(async () => {
    // A new project on this computer with an agent that is not installed: install it, instead of only saying that it is missing.
    if (!placeOf(cwd) && agent !== agents.muse && fitting.lacks(agent) && (await fitting.look()).has(agent.id)) { starting = null; store.set('folder', cwd); show(null, `${agent.name} is not installed.`); return fitting.open(false); }
    await leave();
    unsent.use(`new:${cwd}`);
    store.set('folder', cwd);
    if (cwd !== loose) store.set('recent', [cwd, ...store.get('recent', []).filter((x) => x !== cwd)].slice(0, 8));
    side.reveal(cwd);
    show(null, 'Starting a session…', { keepPage });
    let s;
    try { s = await create(cwd === loose ? await invoke('loose_folder') : cwd, agent); } finally { if (mine === starts) starting = null; refresh(); }
    // The user may have opened another session, or asked for another one, while this one was being made.
    if (agent === agents.devin) visit(cwd);
    if (current || mine !== starts) await remove(s); else { show(s, '', { keepPage: true }); if (eager) { eager = false; submit(); } }
  }, () => startIn(cwd, agent));
}

async function pickElsewhere() { const path = await guardValue(pickPlace); if (path) startIn(path); }
async function guardValue(action) { let value = null; await guard(async () => { value = await action(); }); return value; }
async function pickFolder() {
  const picked = await invoke('pick_folder');
  if (picked) startIn(picked);
}

/** Prepares a session not connected to its agent yet; safe to call any number of times. */
function prepare(s) {
  if (s.ready) return unfold(s);
  if (!s.loading) setTimeout(refresh);
  s.loading ??= (s.empty ? renew(s) : load(s).then(() => { if (s.outside) talk.note(s, 'This session comes from Claude Desktop or a terminal. When you send a message, it continues here as a copy; the original stays as it is.'); })).finally(() => { s.loading = null; refresh(); });
  return s.loading;
}

/** Puts the agent session that is now active into the combined session. */
function adopt(s, { link, session: id, configOptions }) {
  s.account = accountOfSession.get(id) ?? null;
  turnsOf.move(markOf(s), link.id);
  if (markOf(s) !== link.id) journal.forget(s, link.id).catch((e) => talk.note(s, String(e), 'error'));
  notes.move(markOf(s), link.id);
  side.moved(markOf(s), link.id);
  if (!s.empty) unsent.move(markOf(s), link.id);
  const marks = ['pinned', 'archived'].filter((name) => link.id !== markOf(s) && marked(name, s));
  for (const name of marks) setMark(name, s, false);
  s.outside = false;
  if (id !== s.id) {
    talks.watchers.stop(s);
    sessions.delete(s.id);
    trail.list = trail.list.map((x) => (x === s.id ? id : x));
    s.id = id;
    sessions.set(id, s);
  }
  clearTimeout(s.timer);
  Object.assign(s, { link, options: configOptions ?? [], steps: [], usage: null, window: null, limit: null, approved: null, finished: [], side: null, ready: true });
  for (const name of marks) setMark(name, s, true);
}

/** The first choices for an agent that just joined. Permissions never carry over from the previous agent. */
async function settle(s, created) {
  if (created) {
    await applyOptions(s, startOptions(s.home, agentOf(s)));
    if (agentOf(s).extras && s.folders.length) await setFolders(s, s.folders, [], true);
  }
  const mode = s.options.find((o) => o.id === 'mode');
  if (/^bypass/.test(mode?.currentValue)) await setOption(s, 'mode', agentOf(s).startMode);
}

// ---- Long histories ----

/** Turns drawn when a session opens, those added with every scroll upwards, and the limit before tidying up. */
const SHOWN = 12, MORE = 12, MOST = 40;

/** What still has to be known about the part that is not drawn: background tasks and files produced. */
function note(s, u) {
  if (u.sessionUpdate === 'agent_switch') { for (const task of [...s.tasks.values(), ...s.agents.values()]) if (task.end === null) end(task); return; }
  if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') return;
  const data = merge(s.kept, u);
  track(s.tasks, { ...data, ...u }, false);
  remember(s, data);
}
function remember(s, data) {
  if (data.status !== 'completed' || !['created', 'edited'].includes(category(data))) return;
  const path = data.content?.find((c) => c.type === 'diff')?.path ?? data.locations?.[0]?.path;
  if (path) { s.outputs.delete(path); s.outputs.add(path); }
}
/** Only the output of background tasks can still be opened from outside the conversation. */
function forgetTools(s) {
  const calls = new Set([...s.tasks.values()].map((t) => t.call));
  for (const id of s.kept.keys()) if (!calls.has(id)) s.kept.delete(id);
}

function paintOne(s, u, known) {
  if (u.sessionUpdate === 'user_message_chunk') {
    // Two messages in a row without an answer in between stay two bubbles.
    if (known.mark !== markIn(u)) s.block = null;
    known.mark = markIn(u);
    talk.stream(s, 'user', u.content, u._meta?.['cognition.ai/clientMessageId'] ?? null, u.at);
  } else if (u.sessionUpdate === 'agent_switch') talk.switched(s, u);
  else if (u.sessionUpdate !== 'tool_call_update' || known.has(u.toolCallId)) { if (u.toolCallId) known.add(u.toolCallId); draw1(s, u); }
}

/** Draws the turns from `from` up to `to` off screen, and returns their nodes. */
async function paintTurns(s, from, to) {
  const list = await s.past.read(from, to), box = el('div', { className: 'log' }), known = new Set();
  // The drawing functions always add at the end of `s.log`, so that end is borrowed briefly. Nothing happens in between.
  const keep = Object.fromEntries(['log', 'block', 'group', 'plan', 'status', 'marker', 'tools', 'loading', 'lastText'].map((k) => [k, s[k]]));
  Object.assign(s, { log: box, block: null, group: null, plan: null, status: null, marker: null, tools: new Map(), loading: true });
  try { for (const u of list) paintOne(s, u, known); talk.finish(s); } finally { Object.assign(s, keep); }
  // The text follows within 50 ms at most, and its height has to be settled before it is inserted.
  await new Promise((r) => setTimeout(r, 70));
  return [...box.children];
}

/** Draws the last turns once the history is complete. */
async function openPast(s) {
  s.filling = false;
  s.past ??= past();
  forgetTools(s);
  s.past.seal();
  s.hidden = Math.max(0, s.past.count - SHOWN);
  const nodes = await paintTurns(s, s.hidden ? s.hidden + 1 : 0, Infinity);
  dress(s, nodes, s.hidden);
  s.log.prepend(...nodes);
  if (s.review?.node && !s.log.contains(s.review.node)) s.log.append(s.review.node);
  talk.mark(s);
  notes.keep(s, messagesIn(s));
  notes.mark(s);
  s.block = s.group = null;
}

/** Older turns, when the user scrolls near the top. The reading position does not shift. */
async function older(s) {
  if (!s?.hidden || s.digging || s.loading) return;
  s.digging = true;
  try {
    const from = Math.max(0, s.hidden - MORE), nodes = await paintTurns(s, from ? from + 1 : 0, s.hidden + 1);
    dress(s, nodes, from);
    const box = scrollerOf(s), tall = box?.scrollHeight ?? 0;
    if (box) box.style.overflowAnchor = 'none';
    s.log.prepend(...nodes);
    s.hidden = from;
    if (box) { box.scrollTop += box.scrollHeight - tall; requestAnimationFrame(() => { box.style.overflowAnchor = ''; }); }
    talk.mark(s);
    notes.mark(s);
  } finally { s.digging = false; }
  const box = scrollerOf(s);
  if (box && s.hidden && box.scrollTop < 300) return older(s);
}

/** Takes old turns off the screen once there are too many, as long as the user is at the bottom. */
function trim(s, most = MOST, keep = SHOWN) {
  const box = scrollerOf(s), count = messagesIn(s) - s.hidden;
  if (!s.past || s.busy || s.digging || count <= most || (box && box.scrollHeight - box.scrollTop - box.clientHeight > 200)) return;
  s.past.seal();
  const cut = [...s.log.querySelectorAll('.message')][count - keep];
  while (s.log.firstChild && s.log.firstChild !== cut) s.log.firstChild.remove();
  s.hidden += count - keep;
  for (const [id, t] of s.tools) if (!s.log.contains(t.node)) { s.tools.delete(id); s.kept.set(id, t.data); remember(s, t.data); }
  forgetTools(s);
}

/** Sessions that are out of sight and not working: their drawing is released, and drawn again from the record when opened. */
const WARM = 2;
/** Claude may have set an alarm of its own; it only rings while its process runs. */
function hasAlarm(s, { title, rawInput }) {
  if (/^Used (CronCreate|Monitor)$/.test(title ?? '')) s.awakeUntil = Infinity;
  if (title === 'Used ScheduleWakeup') s.awakeUntil = Math.max(s.awakeUntil ?? 0, Date.now() + (Number(rawInput?.delaySeconds) || 3600) * 1000 + 10 * 60_000);
}
const resting = (s) => !(s.awakeUntil > Date.now()) && s.ready && !s.busy && !s.empty && !s.asks.size && !s.queue.length && !s.loading && !s.digging && !s.helperOf && !s.helper && ![...s.tasks.values(), ...s.agents.values()].some((t) => t.end === null);
function release() {
  const idle = [...sessions.values()].filter((s) => !scrollerOf(s) && !s.asleep && s.past && s.log.firstChild && resting(s)).sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0));
  for (const s of idle.slice(WARM)) {
    s.past.seal();
    for (const { data } of s.tools.values()) remember(s, data);
    for (const [id, t] of s.tools) s.kept.set(id, t.data);
    forgetTools(s);
    const { outputs, kept, hidden } = s;
    talk.reset(s);
    Object.assign(s, { outputs, kept, hidden, folded: true });
  }
}
async function unfold(s) {
  if (!s.folded) return;
  s.folded = false;
  s.loading = openPast(s).finally(() => { s.loading = null; });
  await s.loading;
}

/** Every Claude session has its own process of hundreds of MB. Those idle for long are closed; the next message opens them again. */
const REST = store.get('rest', 10 * 60_000);
setInterval(() => {
  release();
  for (const s of sessions.values()) {
    if (agentOf(s) !== agents.claude || s.asleep || !resting(s) || Date.now() - Math.max(s.usedAt ?? 0, s.seenAt ?? 0) < REST) continue;
    s.asleep = true;
    invoke('claude_sleep', { session: s.id }).catch(() => {});
  }
}, Math.min(60_000, REST));

async function load(s) {
  talk.reset(s);
  s.tasks.clear();
  s.agents.clear();
  Object.assign(s, { past: past(), kept: new Map(), outputs: new Set(), hidden: 0, folded: false, filling: true, seenAt: Date.now() });
  try { await fetchPast(s); journal.seed(s); await datePast(s).catch(() => {}); } finally { await openPast(s); }
}

/** When the messages of a repeated conversation were sent. It can have parts with several agents. */
async function datePast(s) {
  if (placeOf(s.cwd) && !s.link) return;
  s.past?.stamp(await invoke('message_times', { sessions: [...new Set([s.id, ...Object.values(s.link?.parts ?? {})])] }));
}

async function fetchPast(s) {
  if (s.link) {
    s.steps = [];
    const all = await invoke('load_link', { link: s.link.id });
    // Revert steps usually arrive before the answer, so they must not be cleared.
    const steps = s.steps;
    adopt(s, all);
    s.steps = steps;
    for (const u of all.updates) receive(s, u);
    for (const task of [...s.tasks.values(), ...s.agents.values()]) if (task.end === null) end(task);
    if (all.created) await settle(s, true);
    talk.mark(s);
    return;
  }
  if (s.outside) await invoke('open_outside', { session: s.id, cwd: s.cwd, title: s.title });
  const loaded = await invoke('load_session', { session: s.id, cwd: s.cwd, folders: s.folders, helper: Boolean(s.helperOf) });
  Object.assign(s, { ready: true, options: loaded.configOptions ?? s.options });
}

/** Devin does not store empty sessions, so after Devin dies the session is made again with the same choices. */
async function renew(s) {
  const wanted = s.options, old = s.id;
  const made = await invoke('new_session', { cwd: s.cwd, agent: agentOf(s).id });
  sessions.delete(old);
  unused.remove(old);
  s.id = made.sessionId;
  s.options = made.configOptions ?? [];
  sessions.set(s.id, s);
  unused.add(s.id);
  await applyOptions(s, wanted);
  s.ready = true;
  if (s.folders.length) await setFolders(s, s.folders, [], true);
}

const choices = (o) => o.options.flatMap((c) => c.options ?? [c]);

/** Sets the choices that differ, as long as this account or model really offers them. */
async function applyOptions(s, wanted) {
  for (const { id, currentValue } of wanted) {
    const now = s.options.find((o) => o.id === id);
    if (now && now.currentValue !== currentValue && choices(now).some((c) => c.value === currentValue)) await setOption(s, id, currentValue);
  }
}

async function setOption(s, option, value) {
  const result = await invoke('set_option', { session: s.id, option, value });
  s.options = result.configOptions ?? s.options;
}

async function leave() {
  const s = current;
  current = null;
  if (s?.empty) await remove(s).catch(() => {});
}

// History for the back and forward buttons.
const trail = { list: [], at: -1 };
function reachable(step) {
  // An empty session is not in the history, so from there "back" means the last session in it.
  const outside = step < 0 && current?.id !== trail.list[trail.at] ? 1 : 0;
  for (let i = trail.at + step + outside; trail.list[i]; i += step) if (sessions.has(trail.list[i])) return i;
  return -1;
}
function walk(step) {
  const i = reachable(step);
  if (i < 0) return;
  trail.at = i;
  select(sessions.get(trail.list[i]), false);
}

// ---- Two sessions side by side ----

let second = null;
const pane = split({
  node: $('beside'), stop: (s) => stop(s), swap: () => select(second), close: () => closeBeside(),
  queueRows: (s) => queueRows(s),
  send: (s, text, queue) => guard(async () => { const message = { text, blocks: [{ type: 'text', text }] }; if (!await whenReady(s, message)) return; if (queue && s.busy) s.queue.push(message); else deliver(s, message); refresh(); }),
});
/** The way back to the newest message, once it is well out of sight. */
function showDown() { $('down').hidden = !current || !scroll.contains(current.log) || scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 400; }
$('down').onclick = () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' });
scroll.addEventListener('scroll', showDown, { passive: true });
for (const box of [scroll, pane.scroll]) box.addEventListener('scroll', () => { if (box.scrollTop < 500) older(box === scroll ? (scroll.contains(current?.log) ? current : null) : second); }, { passive: true });
const scrollerOf = (s) => (s === current ? scroll : s === second ? pane.scroll : null);
function openBeside(s) {
  if (s === current || s === second) return s === second && pane.focus();
  return guard(async () => {
    second = s;
    s.unread = false;
    pane.show(s);
    refresh();
    await prepare(s);
    if (s !== second) return;
    pane.scroll.scrollTop = pane.scroll.scrollHeight;
    refresh();
    pane.focus();
  });
}
function closeBeside() { second = null; pane.show(null); refresh(); }

async function select(s, remember = true, { keepPage = false } = {}) {
  // The one on the side becomes the main one, and the other way around.
  if (s === second) { second = current && !current.empty ? current : null; pane.show(second); }
  if (s !== current) { eager = false; await leave(); }
  if (remember && trail.list[trail.at] !== s.id) { trail.list.splice(trail.at + 1, Infinity, s.id); trail.at = trail.list.length - 1; }
  s.unread = false;
  s.seenAt = Date.now();
  side.reveal(s.home);
  show(s, '', { keepPage });
  if (!s.ready || s.folded) await guard(() => prepare(s), () => select(s));
  setTimeout(release, 3000);
  if (s.ready && limitsFor(s)?.length === 0) invoke('claude_control', { session: s.id, request: { subtype: 'get_usage' } }).then((r) => setLimits(null, limitsOf(r), limitsKey(s), agentOf(s))).catch(() => {});
  if (scroll.contains(s.log)) scroll.scrollTop = scroll.scrollHeight;
  refresh();
}

/** The waiting screen; one that ends in "…" is really doing something. */
const waitScreen = (message) => el('div', { className: 'welcome' }, ...(message.endsWith('…') ? [el('span', { className: 'spark' }, el('i'), el('i'), el('i'))] : []), el('span', { textContent: message }));

let emptyText = '';
function show(s, message = '', { keepPage = false } = {}) {
  // A page opened during startup stays in front while its underlying session becomes ready.
  const behind = keepPage && scroll.querySelector(':scope > .page');
  if (behind && s !== current) readAt = Number.MAX_SAFE_INTEGER;
  emptyText = message;
  if (s !== current) mic.stop();
  current = s;
  banner.hidden = true;
  if (!behind) {
    scroll.replaceChildren(s ? s.log : waitScreen(message));
    scroll.scrollTop = scroll.scrollHeight;
  }
  // While a session is being prepared, the box already belongs to it.
  if (s) unsent.use(draftKey(s)); else if (!starting) unsent.use(null);
  if (s) { if (!behind) input.focus(); changes.refresh(); }
  refresh();
}

/** Claude only reads its list of connectors when its process starts, so an idle process is replaced. */
async function reconnected() {
  const s = current;
  if (s?.ready && !s.busy && agentOf(s) === agents.claude) await invoke('claude_folders', { session: s.id, folders: s.folders });
  await env.loadConnectors();
  env.draw(current);
}

function openPage(kind) {
  guard(async () => {
    if (['permissions', 'hooks', 'plugins'].includes(kind) && (current ? agentOf(current) : chosen()) === agents.codex) throw 'Codex keeps these settings in its own app and in ~/.codex/config.toml. This page does not change them yet.';
    if (['permissions', 'hooks', 'plugins', 'skills'].includes(kind) && (current ? agentOf(current) : chosen()) === agents.muse) throw 'Muse has these on muse.ai, not in this app. Choose another agent to change its settings here.';
    if (kind === 'permissions' || kind === 'hooks') {
      if (!folder()) throw 'Open a project folder first.';
      if (placeOf(current?.cwd ?? folder())) throw `This page changes the settings of this computer. For ${placeOf(current?.cwd ?? folder()).name}, use the agent’s own commands in the terminal there.`;
      const agent = current ? agentOf(current) : chosen(), top = scroll.scrollTop, again = scroll.querySelector('.rule, .page-head'), node = await rulesPage(kind, { agent, cwd: current?.cwd ?? folder(), guard, reload: () => openPage(kind) });
      scroll.replaceChildren(node);
      scroll.scrollTop = again ? top : 0;
      return;
    }
    scroll.replaceChildren(waitScreen('Loading…'));
    const node = await page(kind, {
      guard, removed: reconnected, added: reconnected, signIn: env.signIn, signedIn: (name) => env.needsSignIn(name, false), changed: () => env.loadConnectors().then(() => env.draw(current)),
      cwd: current?.cwd, connectors: listConnectors, whatsapp: talks, openMuse, agent: current ? agentOf(current) : chosen(), claude: (request) => invoke('claude_control', { session: current.id, request }), tools: !agentOf(current).extras ? async (c) => c.known : current?.ready ? async (c) => (await extra(current, 'mcp/listTools', { serverId: c.name })).tools : null,
      toggleTool: (c, toolName) => extra(current, 'mcp/toggleTool', { serverId: c.name, toolName, sourcePath: c.source }),
      skills: () => (commands.get(current?.id) ?? []).map((c) => ({ name: c.name, detail: c.description })),
      useSkill: (name) => { if (!current) return; show(current); box.start('/'); input.setRangeText(`/${name} `, 0, input.value.length, 'end'); input.dispatchEvent(new Event('input')); },
    });
    scroll.replaceChildren(node);
    scroll.scrollTop = 0;
  }, () => openPage(kind));
}

function mapped(next) {
  const usable = (x) => x.on && x.status === 'ready', changed = usable(codeMap) !== usable(next);
  codeMap = next;
  paintCodeMap();
  refresh();
  // A session that is still empty is made again so it takes part at once; running ones are left alone.
  const s = current;
  if (changed && s?.empty && s.ready && !s.busy && !s.reading && !s.folders.length && scroll.contains(s.log)) guard(async () => { current = null; await remove(s); await startIn(s.cwd, agentOf(s)); });
}
async function setCodeMap(on) {
  store.set('code-map', on);
  // The switch changes at once; the answer follows.
  codeMap = { ...codeMap, on };
  mapped(await invoke('code_map', { on }));
}

const planner = schedule({
  store, guard, within: store.get('team-within', undefined), find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; },
  unasked, note: (s, text) => talk.note(s, text),
  ask: (s, text) => bell.needsUser(s, text, s.title), answered: (s) => { if (!s.asks.size) bell.answered(s); }, folders: () => [...new Set([folder(), ...store.get('recent', [])].filter(Boolean))], pick: () => invoke('pick_folder'),
  models: (agent) => (store.get('offers', {})[agent.id]?.model ?? []).map(([value, name]) => { const free = agent === agents.devin ? prices.get(value)?.free : undefined; return [value, free === undefined ? name : `${name} · ${free ? 'Free' : agent.paidBadge}`]; }),
  modes: (agent) => { const known = store.get('offers', {})[agent.id]?.mode ?? []; return known.length ? known : [[agent.startMode, 'Default']]; },
  newest: (task) => invoke('newest_items', { cwd: task.cwd, kind: task.repeat }),
  failed: (task, error) => bell.needsUser({ id: 'scheduled' }, `“${task.name}” could not start`, error),
  opened: (id) => Boolean(owner(id)), open: (id) => select(owner(id)),
  async start(task) {
    const agent = agents[task.agent], before = task.same && task.session ? owner(task.session) : null;
    // The session may have been deleted, archived, or taken over by another agent; then a new one takes its place.
    if (before && !marked('archived', before) && agentOf(before) === agent) {
      await prepare(before);
      while (sessions.has(before.id) && (before.busy || before.queue.length)) await new Promise((r) => setTimeout(r, 1000));
      if (/^bypass/.test(before.options.find((o) => o.id === 'mode')?.currentValue)) throw 'Its session has permissions bypassed, and scheduled tasks do not run that way. Choose another mode in that session.';
      const turn = deliver(before, { text: task.prompt, blocks: [{ type: 'text', text: task.prompt }] }).then((end) => stepOn(before, task, end));
      return { session: before.id, done: turn.then(({ reason, failed }) => failed ?? (reason === 'cancelled' ? 'You stopped it.' : STOP[reason] ?? null)) };
    }
    const s = await create(task.cwd, agent);
    try {
      const wanted = ['model', 'mode'].filter((id) => task[id]).map((id) => ({ id, currentValue: task[id] }));
      await applyOptions(s, wanted);
      // With no user at the screen, failing is better than silently using another permission mode or model.
      for (const { id, currentValue } of wanted) if (s.options.find((o) => o.id === id)?.currentValue !== currentValue) throw `${agent.name} no longer offers the ${id === 'mode' ? 'permission mode' : 'model'} “${currentValue}”. Edit the task to choose another.`;
      if (/^bypass/.test(s.options.find((o) => o.id === 'mode')?.currentValue)) throw 'Scheduled tasks do not run with permissions bypassed.';
    } catch (error) { await remove(s).catch(() => {}); throw error; }
    Object.assign(s, { title: task.same ? task.name : `${task.name} · ${when(Date.now(), 0)}`, named: true });
    const turn = deliver(s, { text: task.prompt, blocks: [{ type: 'text', text: task.prompt }] }).then((end) => stepOn(s, task, end));
    return { session: s.id, done: turn.then(({ reason, failed }) => {
      // Devin only stores a session once it has a message. A title that could not be saved does not fail the task.
      if (!s.link) invoke('rename_session', { session: s.id, title: s.title }).catch(() => {});
      return failed ?? (reason === 'cancelled' ? 'You stopped it.' : STOP[reason] ?? null);
    }) };
  },
});
/** The further steps of a scheduled task, as long as each one ends well. */
async function stepOn(s, task, end) {
  const steps = task.steps ?? [], good = () => !end.failed && !['cancelled', 'refusal'].includes(end.reason);
  for (const [i, step] of steps.entries()) {
    if (!good()) break;
    if (step.wait) {
      const words = step.text.replace(/\s+/g, ' ').slice(0, 120);
      bell.needsUser(s, `“${task.name}” waits for you`, `Next step: ${words}`);
      // The session may be deleted while it waits.
      const yes = await new Promise((r) => { const gone = setInterval(() => { if (!sessions.has(s.id)) { clearInterval(gone); r(false); } }, 4000); talk.offer(s, `Step ${i + 2} of ${steps.length + 1}: ${words}`, 'Continue', () => { clearInterval(gone); r(true); }); });
      if (!yes) return { reason: 'cancelled', failed: null };
    }
    // What the user or the agent started in between comes first.
    while (sessions.has(s.id) && (s.busy || s.queue.length)) await new Promise((r) => setTimeout(r, 500));
    if (!sessions.has(s.id)) return { reason: 'cancelled', failed: null };
    end = await deliver(s, { text: step.text, blocks: [{ type: 'text', text: step.text }] });
  }
  return end;
}
/** The session that holds this agent ID, even when its agent has changed since. */
const owner = (id) => sessions.get(id) ?? [...sessions.values()].find((s) => Object.values(s.link?.parts ?? {}).includes(id));
function openScheduled() { scroll.replaceChildren(planner.node); planner.show(); scroll.scrollTop = 0; }

/** How much of the agent's work the conversation shows. */
const VIEWS = { summary: ['Summary', 'Only messages, answers and changed files'], normal: ['Normal', 'Steps folded into one line'], verbose: ['Verbose', 'Every step and thought unfolded'] };
function setView(id) {
  store.set('view', id);
  document.body.dataset.view = id;
  for (const s of sessions.values()) for (const d of s.log.querySelectorAll(':scope > details.group')) d.open = id === 'verbose';
}
document.body.dataset.view = store.get('view', 'normal');

/** `value` is light, dark or the same as Windows; `look` is the color theme. */
function setTheme(value, look = store.get('look', 'blue')) {
  store.set('theme', value);
  store.set('look', look);
  document.documentElement.style.colorScheme = value === 'system' ? '' : value;
  document.documentElement.dataset.look = look;
  dock.follow();
  shells.recolor();
  picture?.follow();
}
let picture = null;
setTheme(store.get('theme', 'system'));
picture = backdrop({ store, guard });

/** The row about this app's own version in Settings. */
function appUpdateItem(item) {
  const button = el('button'), later = el('button', { textContent: 'Cancel', onclick: () => fresh.cancel() }), row = item('All in One Code', '', el('span', { className: 'update-buttons' }, later, button)), about = row.querySelector('p');
  drawUpdate = async () => {
    const { phase, text } = fresh.state(), working = ['downloading', 'installing'].includes(phase);
    later.hidden = phase !== 'waiting';
    button.disabled = working;
    button.textContent = { found: 'Install', waiting: 'Install now', downloading: 'Downloading…', installing: 'Installing…' }[phase] ?? 'Check for updates';
    button.onclick = () => (phase === 'found' ? fresh.start() : phase === 'waiting' ? confirmAction('Install now?', 'Agents that work are stopped, and so is what they run in the background.', 'Stop them and install').then((yes) => yes && fresh.now()) : fresh.check());
    about.textContent = text ?? `Version ${await window.__TAURI__.app.getVersion()}`;
    about.className = { failed: 'bad', same: 'good' }[phase] ?? '';
  };
  drawUpdate();
  return row;
}
let drawUpdate = () => {};
const fresh = selfUpdate({
  invoke, version: () => window.__TAURI__.app.getVersion(), changed: () => drawUpdate(),
  rest: () => [...sessions.values()].every((s) => !s.busy && !s.asks.size && !s.queue.length && ![...s.tasks.values(), ...s.agents.values()].some((t) => t.end === null)),
  leave: () => store.set('come-back', current && !current.empty ? markOf(current) : null),
});
const spent = spendingPage({
  invoke, agents: [agents.claude, agents.devin, agents.codex, agents.muse],
  limits: () => Object.entries(limits).filter(([, list]) => list.length).map(([key, list]) => ({ name: accounts.get(key)?.email || agents[key.split(':')[0]].name, list: list.map((x) => ({ ...x, reset: resetText(x.resets) })) })),
});
const serve = services({
  invoke, guard, folders: () => [...new Set([...sessions.values()].map((s) => s.cwd))].slice(0, 40),
  async allow(s, what) {
    const me = agentOf(s).name;
    if (silently(s, `${me}: ${what}`)) return true;
    bell.needsUser(s, `${me} wants to ${what}`, s.title);
    return confirmAction(`Let ${me} ${what}?`, 'Connections to it are cut for a moment.', 'Allow', false).finally(() => bell.answered(s));
  },
});
const overview = board({ sessions: () => [...sessions.values()].filter((s) => !s.empty && !s.helperOf && !marked('archived', s)), background: (s) => behind(s), select: (s) => select(s), folderName });
/** What still runs or is waited for in the background of a session. */
const behind = (s) => [...s.agents.values(), ...s.tasks.values(), ...awake.list(s)].filter((t) => t.end === null).map((t) => t.command.trim().split('\n')[0]);
let settingsPage = null, shownAgent = null;
function openSettings(start = settingsPage?.section(), agent = null) {
  shownAgent = agent;
  settingsPage = settings({
    devices,
    whatsappNotify: () => store.get('whatsapp-notify', 'direct'), setWhatsappNotify: (value) => store.set('whatsapp-notify', value),
    hidden: () => store.get('hide-from-sharing', false), setHidden: (on) => guard(async () => { if (!await hideFromSharing(on) && on) throw 'Windows could not hide the app on this computer. Share a single window instead of the whole screen.'; }),
    start: typeof start === 'string' ? start : undefined, connect: connectAgents,
    own: { list: () => invoke('own_sounds'), add: () => guard(async () => { const [path] = await invoke('pick_files'); return path ? invoke('add_sound', { path }) : null; }), remove: async (name) => await confirmAction('Remove this sound?', `“${name}” is deleted from this app. Your original file stays.`, 'Remove') && (await guard(() => invoke('remove_sound', { name })), true), update: appUpdateItem },
    get: preference, set: (name, value) => store.set(`notify-${name}`, value), preview: bell.preview,
    version: (agent) => (versions[agent.id] ? Promise.resolve(versions[agent.id]) : readVersion(agent)), updates,
    theme: () => store.get('theme', 'system'), setTheme, look: () => store.get('look', 'blue'), setLook: (value) => setTheme(store.get('theme', 'system'), value), backdrop: () => picture.page(), zoom: () => zoom, setZoom, language, setLanguage: (value) => store.set('dictation-language', value), hearing: { local: hearsHere, use: (on) => store.set('dictation-local', on), status: () => invoke('speech_status'), download: () => invoke('speech_download'), remove: () => guard(() => invoke('speech_remove')) },
    shares, setShares: (on) => { store.set('shared-notes', on); invoke('notes_for_agents', { on }); refresh(); },
    operates, setOperates: (on) => { store.set('computer', on); invoke('computer_for_agents', { on }); }, pause: { on: () => store.get('auto-pause', false), limit: () => store.get('auto-limit', 10), who: () => store.get('auto-pause-for', 'both'), set: (name, value) => store.set({ on: 'auto-pause', limit: 'auto-limit', who: 'auto-pause-for' }[name], value) }, resumes, setResumes: (on) => store.set('resume', on), continues, setContinues: (on) => store.set('continue-after', on), recovers: journal.enabled, setRecovers: (on) => guard(() => journal.set(on)), waitsOut: () => store.get('wait-out', true), setWaitsOut: (on) => store.set('wait-out', on), moves: () => store.get('movement', true), setMoves: (on) => { store.set('movement', on); showMovement(); }, archives, setArchives: (on) => store.set('archive-merged', on), crossed, setCrossed: (on) => { store.set('crossing', on); invoke('sessions_for_agents', { on }); }, teamwork, setTeamwork: (on) => { store.set('teamwork', on); invoke('team_for_agents', { on }); }, agentPreview, setAgentPreview: (on) => { store.set('agent-preview', on); tellPreview(); }, verifies, setVerifies: (on) => { store.set('verify', on); tellPreview(); }, suggestions, setSuggestions: (on) => { store.set('suggestions', on); invoke('claude_suggestions', { on }); }, outside: () => outside, setOutside, watchOutside(paint) { paintOutside = paint; paint(); }, codeMap: () => codeMap, setCodeMap, watchCodeMap(paint) { paintCodeMap = paint; paint(); },
  });
  scroll.replaceChildren(settingsPage.node);
  scroll.scrollTop = 0;
}
function openUsage() { scroll.replaceChildren(spent.open()); scroll.scrollTop = 0; }

/** Pins and the archive are only notes of this app; the sessions themselves are not touched. */
const marked = (name, s) => store.get(name, []).includes(markOf(s));
function setMark(name, s, on) {
  const rest = store.get(name, []).filter((id) => id !== markOf(s));
  store.set(name, on ? [...rest, markOf(s)] : rest);
}
/** Out of the sidebar until `until`; `undefined` wakes it. It wakes early when it needs the user. */
function snooze(s, until) {
  const { [markOf(s)]: _, ...rest } = store.get('snoozed', {});
  store.set('snoozed', until === undefined ? rest : { ...rest, [markOf(s)]: until });
  refresh();
  if (until !== undefined && s === current) startIn(s.home);
}
function wakeUp() {
  const kept = store.get('snoozed', {});
  if (!Object.keys(kept).length) return;
  const by = new Map([...sessions.values()].map((s) => [markOf(s), s])), { over, rest } = wokenOf(kept, (mark) => { const s = by.get(mark); return Boolean(s && (s.asks.size || s.unread)); });
  if (!over.length) return;
  store.set('snoozed', rest);
  for (const mark of over) { const s = by.get(mark); if (s && !s.unread && !s.asks.size) { s.unread = true; bell.finished?.(s, `${s.title || 'A session'} is back`, 'You snoozed it until now.'); } }
  refresh();
}
setInterval(wakeUp, 20_000);

// ---- Going on after a restart ----

const continues = () => store.get('continue-after', true);
let turnsKept = null, turnsTaken = false;
/** Notes which turns run, so that they can go on when the app closes in the middle of them. */
function keepTurns() {
  if (!turnsTaken) return;
  const now = JSON.stringify(openTurns([...sessions.values()], markOf, (s) => agentOf(s).id));
  if (now !== turnsKept) localStorage.setItem('open-turns', turnsKept = now);
}
setInterval(() => { if (turnsTaken) store.set('alive', Date.now()); }, 30_000);
async function takeTurns() {
  const list = store.get('open-turns', []), closedFor = Date.now() - store.get('alive', Date.now()), by = new Map([...sessions.values()].map((s) => [markOf(s), s]));
  // Until each is taken up again, it stays in the list: the app may close once more.
  const left = new Set(list.map((x) => x.mark));
  for (const turn of list) {
    let s = by.get(turn.mark);
    const what = verdict(turn, closedFor);
    left.delete(turn.mark);
    if ((!s && !(turn.unsent && agents[turn.agent])) || (s && marked('archived', s))) continue;
    try {
      s ??= await create(turn.cwd, agents[turn.agent]);
      await prepare(s);
      s.queue.push(...turn.queue.map((text) => ({ text, blocks: [{ type: 'text', text }] })));
      const text = turn.unsent ?? goOnText(), go = () => { deliver(s, { text, auto: !turn.unsent, blocks: [{ type: 'text', text }] }); s.comebacks = turn.chain + 1; };
      if (what === 'go' && continues()) go();
      else if (turn.busy) { s.unread = s !== current; talk.offer(s, `The app was closed while ${agentOf(s).name} was ${turn.asks ? 'waiting for your answer' : 'working'}.`, 'Continue', go); }
    } catch (error) { bell.needsUser(s, `${s.title || 'A session'} could not continue`, String(error)); }
    store.set('open-turns', [...list.filter((x) => left.has(x.mark)), ...openTurns([...sessions.values()], markOf, (s) => agentOf(s).id)]);
    refresh();
  }
  turnsTaken = true;
  refresh();
}
function archive(s, on) {
  guard(async () => {
    if (on && s.busy) throw `Stop ${agentOf(s).name} before archiving this session.`;
    setMark('archived', s, on);
    if (on) setMark('pinned', s, false);
    refresh();
    if (on && s === second) closeBeside();
    if (on && s === current) await startIn(s.home);
  });
}
function actions(s) {
  if (marked('archived', s)) return [{ label: 'Unarchive', run: () => archive(s, false) }, ...(s.outside ? [{ label: 'Delete original…', danger: true, run: () => removeOriginal(s) }] : [{ label: 'Delete', danger: true, run: () => confirmRemove(s) }])];
  const pin = marked('pinned', s);
  return [
    ...(s === second ? [{ label: 'Close side by side', run: closeBeside }] : s === current || s.empty ? [] : [{ label: 'Open side by side', key: 'Ctrl+click', run: () => openBeside(s) }]),
    { label: pin ? 'Unpin' : 'Pin', run: () => { setMark('pinned', s, !pin); refresh(); } },
    ...(s.empty ? [] : [markOf(s) in store.get('snoozed', {}) ? { label: 'Wake up', run: () => snooze(s, undefined) } : { label: 'Snooze', sub: () => naps().map(([label, until]) => ({ label, run: () => snooze(s, until) })) }]),
    // The original belongs to Claude Desktop or the terminal, so deleting it has a warning of its own.
    ...(s.outside ? [] : [{ label: 'Rename', run: () => rename(s) }]),
    ...(s.outside || s.empty || s.link ? [] : [{ label: 'Duplicate', hint: 'Continue in a copy of this conversation. This one stays as it is', run: () => guard(async () => { await prepare(s); for (let i = 0; i < 30 && !s.steps.length; i++) await new Promise((r) => setTimeout(r, 100)); await fork(s, s.steps.at(-1)?.stepId); }) }]),
    ...(s.empty ? [] : [{ label: 'Archive', run: () => archive(s, true) }]),
    ...(s.outside ? [{ label: 'Delete original…', danger: true, run: () => removeOriginal(s) }] : [{ label: 'Delete', danger: true, run: () => confirmRemove(s) }])];
}

async function rename(s) {
  const title = await askText('Rename session', s.title);
  if (title && title !== s.title) guard(async () => { await (s.link ? invoke('update_link', { link: s.link.id, title }) : invoke('rename_session', { session: s.id, title })); s.title = title; refresh(); });
}

/** The original session of Claude Desktop or the terminal, at the user's request. */
async function removeOriginal(s) {
  if (!await confirmAction('Delete the original session?', [`“${s.title}” was made in Claude Desktop or a terminal. Deleting it removes the conversation there too, not only from this list. This can't be undone.`, 'To only hide it here, archive it instead.'], 'Delete everywhere')) return;
  guard(async () => {
    const home = s.home;
    await invoke('delete_outside', { session: s.id, cwd: s.cwd });
    for (const name of ['pinned', 'archived']) setMark(name, s, false);
    turnsOf.drop(markOf(s));
    unsent.drop(markOf(s));
    await journal.forget(s).catch((e) => talk.note(s, String(e), 'error'));
    notes.drop(markOf(s));
    sessions.delete(s.id);
    if (s === current) { current = null; await startIn(home); }
    refresh();
  });
}

async function confirmRemove(s) {
  if (s.busy) return guard(() => { throw `Stop ${agentOf(s).name} before deleting this session.`; });
  const tree = apart(s.cwd), shared = tree && [...sessions.values()].some((x) => x !== s && !x.helperOf && x.cwd === s.cwd);
  const work = tree && !shared ? await invoke('worktree_state', { root: tree.root, branch: tree.branch }).catch(() => null) : null, spare = work && !work.dirty && !work.commits;
  const fate = !tree || shared ? [] : [spare ? `Its worktree on ${tree.branch} has no work left in it and is deleted too.` : `Its worktree stays, because it has work that is nowhere else: ${tree.root}`];
  if (!await confirmAction('Delete this session?', [`“${s.title}” will be deleted${s.link ? ` from ${agentsOf(s).map((a) => a.name).join(' and ')}` : agentOf(s).extras ? ' from Devin' : ', together with the copy ' + (agentOf(s) === agents.codex ? 'Codex' : 'Claude Code') + ' keeps on this computer'}. This can't be undone.`, ...fate], 'Delete')) return;
  guard(async () => {
    const home = s.home, left = await remove(s);
    if (left) setTimeout(() => guard(() => { throw `The session is deleted here, but the agent's own copy could not be: ${left}`; }), 300);
    // If this continued a Claude Desktop session, the original appears again.
    if (agentsOf(s).includes(agents.claude)) loadOutside();
    if (s === current) { current = null; await startIn(home); }
    refresh();
    if (!spare) return;
    await invoke('worktree_remove', { home, root: tree.root, branch: tree.branch });
    delete worktrees[s.cwd.toLowerCase()];
    store.set('worktrees', worktrees);
  });
}

/** Runs an action; a failure appears above the conversation. */
/** Windows does not allow the microphone. Only the user can change that, so this opens the right page and goes on by itself afterwards. */
async function openMicrophone() {
  if (!await invoke('microphone_blocked')) return false;
  let looking = null;
  const stop = () => { clearInterval(looking); banner.hidden = true; }, note = el('span', { textContent: 'Windows does not let desktop apps use the microphone.' });
  banner.replaceChildren(note, el('span', { className: 'space' }), el('button', { textContent: 'Open microphone settings', onclick: () => {
    invoke('open_microphone_settings').catch((e) => { note.textContent = String(e); });
    note.textContent = 'Turn on “Microphone access” and “Let desktop apps access your microphone”. Dictation then starts by itself.';
    clearInterval(looking);
    const since = Date.now();
    looking = setInterval(async () => {
      if (banner.firstChild !== note || Date.now() - since > 300_000) return clearInterval(looking);
      if (await invoke('microphone_blocked')) return;
      stop();
      if (!mic.active()) mic.toggle();
    }, 1000);
  } }), el('button', { textContent: 'Dismiss', onclick: stop }));
  banner.hidden = false;
  return true;
}
async function guard(action, retry) {
  try {
    await action();
  } catch (error) {
    const hide = () => { banner.hidden = true; };
    banner.replaceChildren(el('span', { textContent: String(error?.message ?? error) }), el('span', { className: 'space' }));
    const where = current?.cwd ?? store.get('folder', null), fix = remedy(String(error?.message ?? error), where);
    if (fix?.command) banner.append(el('button', { textContent: 'Install…', onclick: async () => { if (await confirmAction(`Install ${agents[fix.agent].name} on ${placeOf(where).name}?`, ['This runs the official installer in the terminal panel, on that computer. Sign in there afterwards, then try again.', el('pre', { textContent: fix.command })], 'Install', false)) shells.run(fix.command); } }));
    if (/Muse is not connected/.test(String(error))) banner.append(el('button', { textContent: 'Connect', onclick: () => { hide(); openSettings('providers', agents.muse); } }));
    if (fix?.terminal) banner.append(el('button', { textContent: 'Open terminal', onclick: () => shells.toggle(true) }));
    if (retry) banner.append(el('button', { textContent: 'Try again', onclick: () => { hide(); retry(); } }));
    banner.append(el('button', { textContent: 'Dismiss', onclick: hide }));
    banner.hidden = false;
    const waiting = scroll.querySelector('.welcome');
    if (waiting) waiting.textContent = '';
  }
}

// ---- The frame around it ----

/** The agent's account in use, read from its own CLI. */
const accounts = new Map();
const fitting = setup({
  agents: Object.values(agents), missing: () => invoke('agents_missing'), install: (agent) => invoke('agent_install', { agent }), account: (agent) => accounts.get(accountKey(agent)),
  installed(agent) { accounts.delete(accountKey(agent)); loadAccount(agent); readVersion(agent); refresh(); },
  signIn, shown: (node) => scroll.replaceChildren(node), begin: () => pickFolder(), finished() { store.set('set-up', true); refresh(); },
});
const readAccount = (agent, account = null) => (agent === agents.devin
  ? invoke('devin_info', { kind: 'account' }).then((text) => { const x = parseAccount(text); return { ...x, signedIn: Boolean(x.name || x.email), name: x.name || 'Not signed in' }; })
  : invoke(`${agent.id}_account`, { account }).then(accountOf));
/** The added Claude accounts, by ID, and the one in use: that of the open session, or the one new sessions get. */
let added = [];
const accountNow = (agent) => (agent !== agents.claude ? null : current && agentOf(current) === agent ? current.account ?? null : store.get('claude-account', null));
function loadAccount(agent, account = null) {
  const key = accountKey(agent, account);
  if (accounts.has(key)) return;
  accounts.set(key, { name: agent.name, plan: '', email: '' });
  readAccount(agent, account).catch(() => ({ name: 'Not signed in', plan: '', email: '' })).then((x) => { accounts.set(key, x); refresh(); });
}
function drawAccount(agent) {
  // Asking these two starts them, so that waits until one is used or the list of agents is open.
  for (const a of Object.values(agents)) if (![agents.codex, agents.muse].includes(a) || a === agent) loadAccount(a);
  const now = accountNow(agent);
  if (now) loadAccount(agent, now);
  if (settingsPage?.node.isConnected) settingsPage.drawAccounts();
  fitting.draw();
}
async function signOut(agent) {
  if ([...sessions.values()].some((s) => s.busy && agentOf(s) === agent)) return guard(() => { throw `Wait until ${agent.name} is done.`; });
  const x = accounts.get(agent.id);
  if (!await confirmAction(`Sign out of ${agent.name}?`, agent === agents.muse ? 'This app forgets the sign-in. Your chats stay on muse.ai, and your sessions stay here.' : `${x.email || x.name} is signed out of the ${agent.name} command line on this computer, so other apps and terminals that use it are signed out too. Your sessions stay here.${x.hasKey && !x.key ? ' After that, Claude uses the API key that is set on this computer, which is billed per use.' : ''}`, 'Sign out')) return;
  signing++;
  guard(async () => {
    await invoke('sign_out', { agent: agent.id });
    await invoke('restart_agent', { agent: agent.id });
    accounts.delete(agent.id);
    refresh();
  });
}
/** The CLIs' official updates, in the background. The new version is used once the agent is not working. */
const working = (agent) => [...sessions.values()].some((s) => s.busy && agentOf(s) === agent && !placeOf(s.cwd));
const idle = async (agent) => { while (working(agent)) await new Promise((r) => setTimeout(r, 1000)); };
const updates = updater({
  install: (agent) => invoke('update_agent', { agent: agent.id }), read: (agent) => readVersion(agent), busy: working, idle,
  async changed(agent, version) {
    if (current) talk.note(current, `${agent.name} is now on version ${version}.`);
    await idle(agent);
    await invoke('restart_agent', { agent: agent.id });
  },
});
/** Runs the CLI's official sign-in in the terminal panel, then waits until the account can be read. */
let signing = 0;
let connecting = '';
/** Muse is set up by the app, and signs in through a window of its own. */
async function connectMuse() {
  if (connecting) return;
  const again = Boolean(accounts.get('muse')?.signedIn);
  connecting = 'Starting…';
  refresh();
  await guard(async () => { try { await invoke('muse_connect', { again }); } finally { connecting = ''; accounts.delete('muse'); refresh(); } });
}
await listen('muse-connect', ({ payload }) => { connecting = payload; refresh(); });
async function signIn(agent, account = null) {
  if (placeOf(current?.cwd)) {
    // The account of another computer cannot be read from here, so the user says when it is done.
    const s = current;
    await shells.run(await invoke('sign_in_command', { agent: agent.id, cwd: s.cwd }));
    return talk.offer(s, `Sign in to ${agent.name} on ${placeOf(s.cwd).name} in the terminal below.`, 'I signed in', () => guard(async () => { await invoke('restart_agent', { agent: agent.id }); talk.note(s, 'You can continue.'); }));
  }
  if ([...sessions.values()].some((s) => s.busy && agentOf(s) === agent)) return guard(() => { throw `Wait until ${agent.name} is done.`; });
  if (agent === agents.muse) return connectMuse();
  const mine = ++signing, before = JSON.stringify(await readAccount(agent, account).catch(() => null));
  await shells.run(await invoke('sign_in_command', { agent: agent.id, account }));
  for (let i = 0; i < 100 && mine === signing; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const x = await readAccount(agent, account).catch(() => null);
    if (!x?.signedIn || x.key || JSON.stringify(x) === before) continue;
    // Right after signing in, the CLI sometimes does not know the email and plan yet.
    if (!x.email && i < 95) { i = Math.max(i, 90); continue; }
    accounts.set(accountKey(agent, account), x);
   
    await invoke('restart_agent', { agent: agent.id });
    if (account) await useAccount(account);
    if (current && agentOf(current) === agent) talk.note(current, `Signed in to ${agent.name}. You can continue.`);
    return refresh();
  }
}
/** Another Claude account for the open conversation and for new ones. Other sessions keep theirs. */
function useAccount(account) {
  const s = current && agentOf(current) === agents.claude && !current.outside ? current : null;
  return guard(async () => {
    if (s?.busy || s?.loading) throw 'Wait until Claude is done, or stop it first.';
    if (s && placeOf(s.cwd)) throw `On ${placeOf(s.cwd).name}, Claude uses the account that is signed in there.`;
    await invoke('use_claude_account', { account, session: s?.id ?? null });
    store.set('claude-account', account);
    if (s) {
      s.account = account;
      if (!s.empty) talk.note(s, `Goes on with ${accounts.get(accountKey(agents.claude, account))?.email || 'the other Claude account'}.`);
    }
    refresh();
  });
}
async function addAccount() { await guard(async () => { const id = await invoke('add_claude_account'); added = [...added, id]; await signIn(agents.claude, id); }); }
async function removeAccount(account) {
  if ([...sessions.values()].some((s) => s.busy && s.account === account)) return guard(() => { throw 'Wait until Claude is done with this account.'; });
  const x = accounts.get(accountKey(agents.claude, account));
  if (!await confirmAction('Remove this Claude account?', `${x?.email || 'It'} is signed out in this app. Its conversations stay and go on with your usual account. The account itself is not touched, and you can add it again.`, 'Remove')) return;
  signing++;
  guard(async () => {
    await invoke('remove_claude_account', { account });
    added = added.filter((id) => id !== account);
    accounts.delete(accountKey(agents.claude, account));
    if (store.get('claude-account', null) === account) store.set('claude-account', null);
    for (const s of sessions.values()) if (s.account === account) s.account = null;
    refresh();
  });
}
/** The agents in Settings → Providers, with all accounts. */
const connectAgents = (tools) => providers({
  agents: Object.values(agents), tools, chosen: () => shownAgent ?? (current ? agentOf(current) : chosen()),
  accounts: (agent) => [null, ...(agent === agents.claude ? added : [])].map((id) => ({ id, x: accounts.get(accountKey(agent, id)), now: id === accountNow(agent) })),
  load() { for (const a of Object.values(agents)) loadAccount(a); for (const id of added) loadAccount(agents.claude, id); },
  // Muse is set up when it is connected.
  lacks: (agent) => agent !== agents.muse && fitting.lacks(agent), says: fitting.says, busy: fitting.busy, install: (agent) => { fitting.install(agent); refresh(); },
  signIn, signOut, connecting: () => connecting, use: useAccount, add: addAccount, remove: removeAccount,
  openPage: { muse: openMuse, devin: () => guard(() => invoke('open_url', { url: 'https://app.devin.ai' })) },
});
// Pages such as Settings take the place of the conversation. All of them close the same way, back to where the user was reading.
let readAt = 0;
const onPage = () => Boolean(scroll.querySelector(':scope > .page')) || Boolean(current?.log && !current.log.isConnected);
scroll.addEventListener('scroll', () => { if (current?.log.parentNode === scroll) readAt = scroll.scrollTop; }, { passive: true });
function closePage() {
  if (!current) return show(null, emptyText);
  const top = readAt;
  scroll.replaceChildren(current.log);
  scroll.scrollTop = top;
  input.focus();
}
$('close-page').onclick = $('leave').onclick = closePage;
$('open-settings').onclick = () => openSettings();
$('open-usage').onclick = () => openUsage();
function whichPage() {
  $('close-page').hidden = !onPage();
  const on = Boolean(scroll.querySelector(':scope > :is(.settings, .spending)'));
  $('leave').hidden = !on;
  $('open-settings').hidden = $('open-usage').hidden = on;
  drawRail();
}
new MutationObserver(whichPage).observe(scroll, { childList: true });

let planned = false;
function refresh() {
  for (const s of sessions.values()) if (s.agents.size) post.look(s);
  if (planned) return;
  planned = true;
  requestAnimationFrame(() => { planned = false; draw(); });
}

const queueRows = queueView({ textOf: (message) => unrelay(message.text)?.text ?? (message.text || 'Attachment'), nameOf: (s) => agentOf(s).name, send: (s, message) => guard(async () => { if (await whenReady(s, message)) deliver(s, message); refresh(); }), replace: (s, message) => guard(() => replaceWork(s, message)), refresh,
  // Only the user's own words: not what the app or another session sent.
  editable: (message) => !message.auto && !unrelay(message.text ?? ''),
  edited(s) { if (!s.heldForEdit || s.busy || !sessions.has(s.id)) return; const next = pull(s); if (next) deliver(s, next); } });
/** Takes the first message out of the line. One the user is just changing holds the line until that is done. */
function pull(s) {
  s.heldForEdit = Boolean(s.queue.length) && queueRows.editing(s.queue[0]);
  return s.heldForEdit ? null : s.queue.shift() ?? null;
}
/** Says in one place that the quota is nearly used up, with the number of now, until it is closed or the period is over. */
function drawLimit(s) {
  const box = $('limit'), agent = s && agentOf(s), key = s && limitsKey(s), open = (x) => { const k = `${key}|${x.name}`; return !closedLimits.has(k) || Math.abs(closedLimits.get(k) - endOf(x)) >= 30 * 60_000; };
  const x = s && !s.helperOf && !s.loading ? (limitsFor(s) ?? []).filter((x) => x.percent >= 90 && x.percent < 100 && (!endOf(x) || endOf(x) > Date.now()) && open(x)).sort((a, b) => b.percent - a.percent)[0] : null, now = x ? `${key}|${x.name}` : '';
  box.hidden = !x;
  if (!x) { box.dataset.key = ''; return box.replaceChildren(); }
  // Only what changes is written anew, so that the buttons stay where they are.
  if (box.dataset.key !== now) {
    box.dataset.key = now;
    box.replaceChildren(el('meter', { min: 0, max: 100, ariaHidden: 'true' }), el('span'), el('button', { type: 'button', textContent: `Switch to ${otherThan(agent).name}`, onclick: () => { if (current) switchAgent(current, otherThan(agentOf(current))); } }), el('button', { type: 'button', className: 'tool-button', title: 'Hide until the limit starts again', ariaLabel: 'Hide', onclick: () => { const y = (limitsFor(current) ?? []).find((y) => y.name === x.name) ?? x; closedLimits.set(now, endOf(y)); refresh(); } }, icon('close')));
  }
  const [meter, text] = box.children, says = `${agent.name} has used ${x.percent}% of its ${x.name}. It ${resetText(x.resets)}.`;
  meter.value = x.percent;
  if (text.textContent !== says) text.textContent = says;
  box.classList.toggle('last', x.percent >= 97);
}
/** Offers to summarize a long conversation nobody used for a while, before the user goes on with it. */
function drawHeavy(s) {
  const box = $('heavy'), size = s && !agentOf(s).extras && !s.empty && !s.busy && !s.loading && !s.outside ? store.get('sizes', {})[markOf(s)] : null, show = heavy(size) && s.light !== size.at;
  const key = show ? `${s.id}|${size.at}` : '';
  box.hidden = !show;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!show) return box.replaceChildren();
  const hours = Math.round((Date.now() - size.at) / 3600_000), skip = () => { s.light = size.at; refresh(); };
  box.replaceChildren(el('span', { textContent: `This conversation is long (${Math.round(size.used / 1000)}K tokens) and was not used for ${hours < 48 ? `${Math.max(1, hours)} h` : `${Math.round(hours / 24)} days`}. A summary makes every further message smaller, but loses details.` }),
    el('button', { type: 'button', textContent: 'Summarize first', title: `${agentOf(s).name} reads the conversation once more and goes on with a summary of it`, onclick: () => guard(async () => { settled(s); s.light = size.at; await prepare(s); deliver(s, { text: '/compact', blocks: [{ type: 'text', text: '/compact' }] }); }) }),
    el('button', { type: 'button', textContent: 'Keep it whole', onclick: skip }));
}
function draw() {
  const s = current;
  drawHeavy(s);
  keepTurns();
  drawProgress(s);
  drawLimit(s);
  // A session both agents worked on belongs to neither.
  for (const x of [s, second]) if (x?.log) x.log.dataset.agent = x.link ? 'both' : agentOf(x).id;
  overview.draw();
  $('title').textContent = s ? s.title || 'New session' : 'All in One Code';
  $('find').hidden = !s || s.empty;
  finding.left(s);
  $('chapters').hidden = !s || !notes.list(s).length;
  $('open-muse').hidden = (s ? agentOf(s) : chosen()) !== agents.muse;
  $('title-menu').hidden = $('share').disabled = !s || s.empty;
  $('share').disabled = !s || s.empty;
  $('back').disabled = reachable(-1) < 0;
  $('forward').disabled = reachable(1) < 0;
  input.disabled = !s && !starting;
  $('attach').disabled = $('dictate').disabled = !s;
  input.placeholder = s && [...s.asks.values()].some((x) => x.typed) ? 'Choose above, or just type your answer' : s?.busy ? 'Ctrl+Enter to queue' : 'Describe a task or ask a question';
  $('folder-name').textContent = folder() ? folderName(folder()) : 'Choose folder';
  $('folder').title = folder() ?? '';
  $('where-name').textContent = s?.branch || s?.apart ? 'Worktree' : placeOf(folder())?.name ?? 'Local';
  $('where').disabled = !s?.empty;
  $('where').title = s?.branch ? `In its own worktree, on ${s.branch}` : s?.empty ? 'Choose where this session works' : 'Works in the project folder';
  $('usage').hidden = !s?.usage?.size && !(s && plan(s).limits.length);
  if (!$('usage').hidden) {
    const percent = s.usage?.size ? Math.round((s.usage.used / s.usage.size) * 100) : 0;
    $('usage').style.setProperty('--used', `${percent}%`);
    $('usage').ariaLabel = `${percent}% of context used. Open usage`;
  }
  drawWaking(s);
  $('queue').hidden = !s?.queue.length;
  showQueue($('queue'), queueRows(s));
  refreshSend();
  showDown();
  drawOptions(s);
  drawAccount(s ? agentOf(s) : chosen());
  document.body.style.setProperty('--agent', JSON.stringify((s ? agentOf(s) : chosen()).name));
  $('agent-name').textContent = (s ? agentOf(s) : chosen()).name;
  $('agent').disabled = Boolean(s?.busy || s?.loading);
  $('agent').title = s && !s.empty ? 'Switch agent in this session' : 'Choose the agent for this session';
  rememberAway();
  side.draw([...sessions.values()].filter((x) => !x.helperOf), s, second);
  pane.draw();
  env.draw(s);
  shells.sync();
  dock.sync();
  taskPage.draw(s);
  if (dock.showing('side')) sidePage.draw(s);
}

/** While the agent works the button stops it; with a new message in the box it sends that. */
const stops = () => Boolean(current?.busy) && box.isEmpty();
/** Says that the agent is still starting, and that nothing typed gets lost. */
const waking = { since: 0, timer: null };
function drawWaking(s) {
  const agent = s ? (s.loading && !s.ready ? agentOf(s) : null) : starting, node = $('waking');
  if (!agent) { waking.since = 0; clearInterval(waking.timer); waking.timer = null; node.hidden = true; return; }
  waking.since ||= Date.now();
  waking.timer ??= setInterval(() => drawWaking(current), 1000);
  const seconds = Math.floor((Date.now() - waking.since) / 1000), queued = s ? s.queue.length > 0 : eager;
  const text = `${s && !s.empty ? 'Connecting to' : 'Starting'} ${agent.name}…${queued ? ' Your message will be sent as soon as it is ready.' : ' You can already type.'}${seconds >= 20 ? ' This is taking longer than usual.' : ''}`;
  if (node.hidden || node.dataset.text !== text) { node.dataset.text = text; node.querySelector('span').textContent = text; }
  node.querySelector('small').textContent = seconds >= 3 ? `${seconds}s` : '';
  node.classList.toggle('sending', queued);
  node.hidden = false;
}
function refreshSend() {
  send.disabled = !(current || starting) || (!current?.busy && box.isEmpty());
  if (send.dataset.stops === String(stops())) return;
  send.dataset.stops = stops();
  send.title = send.ariaLabel = stops() ? 'Stop (Esc)' : 'Send (Enter)';
  send.replaceChildren(stops() ? el('i') : icon('send'));
}

const EFFORT = / (Low|Medium|High|XHigh|Max)$/;
/** "SWE-2.1 Medium" is confusing next to the real effort choice, so that ending is dropped. */
const modelName = (c, hasEffort) => (hasEffort && !c.value.startsWith('fusion') ? c.name.replace(EFFORT, '') : c.name);

/** The model menu: four main models, then Effort and all other models as submenus. */
function modelMenu(button, s, model, effort, change) {
  const all = choices(model), start = startOptions(s.home, agentOf(s)).find((o) => o.id === 'model')?.currentValue;
  const find = (test) => all.filter(test);
  const top = [...new Set([
    ...find((c) => c.value === start), ...find((c) => priceOf(s, c.value)?.free), ...agentOf(s).featured.flatMap((re) => find((c) => re.test(c.value)).slice(0, 1)), ...all,
  ])].slice(0, 4);
  // The model in use is always visible in the main menu.
  const now = all.find((c) => c.value === model.currentValue);
  if (now && !top.includes(now)) top[top.length - 1] = now;
  const names = all.map((c) => modelName(c, effort));
  const item = (c) => {
    const price = priceOf(s, c.value), short = modelName(c, effort);
    return { label: names.filter((n) => n === short).length > 1 ? c.name : short, hint: price && !price.free ? `${price.price} per 1M tokens` : c.description, checked: c === now, run: () => change(model, c.value), price };
  };
  menu(button, [
    ...top.map((c, i) => { const x = item(c); return { ...x, key: String(i + 1), badges: [...(c.value === start ? ['Default'] : []), ...(x.price ? [x.price.free ? 'Free' : agentOf(s).paidBadge] : [])] }; }),
    '-',
    ...(effort ? [{ label: 'Effort', note: choices(effort).find((c) => c.value === effort.currentValue)?.name, sub: () => choices(effort).map((c, i) => ({ label: c.name, key: String(i + 1), checked: c.value === effort.currentValue, run: () => change(effort, c.value) })) }, '-'] : []),
    { label: 'More models', sub: () => all.filter((c) => !top.includes(c)).map((c) => { const x = item(c); return { ...x, note: x.price?.price }; }) },
  ]);
}

let shownOptions = null;
function drawOptions(s) {
  const list = (s?.options ?? []).filter((o) => o.type === 'select');
  const key = JSON.stringify([s?.id, s?.ready, list.map((o) => [o.id, o.currentValue, o.options.length]), prices.size]);
  if (key === shownOptions) return;
  shownOptions = key;
  const effort = list.find((o) => o.category === 'thought_level');
  const change = (o, value) => guard(async () => {
    try {
      await setOption(s, o.id, value);
      if (o.category === 'model' && effort) await applyOptions(s, [effort]);
    } finally { shownOptions = null; refresh(); }
  });
  const control = (o) => {
    const all = choices(o), now = all.find((c) => c.value === o.currentValue);
    const common = { type: 'button', disabled: !s.ready, title: `${o.name}: ${now?.name ?? ''}` };
    if (o.category === 'model') {
      const button = el('button', { ...common, className: 'model' }, now ? modelName(now, effort) : o.name);
      if (priceOf(s, o.currentValue)?.free) button.append(el('small', { className: 'free', textContent: 'Free' }));
      if (effort) button.append(el('span', { className: 'effort', textContent: choices(effort).find((c) => c.value === effort.currentValue)?.name ?? '' }));
      button.onclick = () => modelMenu(button, s, o, effort, change);
      return button;
    }
    if (o.category !== 'mode' && all.length === 2) {
      const other = all.find((c) => c.value !== o.currentValue);
      const model = list.find((x) => x.category === 'model')?.currentValue, on = now === all[1];
      const cost = priceOf(s, `${model}-lightning`) ?? priceOf(s, `${model}-fast`), base = priceOf(s, model);
      const flip = async () => {
        // High speed can turn a free model into a paid one.
        if (!on && !cost?.free && !await confirmAction(`Turn on ${all[1].name}?`, `${base?.free ? 'This model is free at standard speed. ' : ''}${all[1].name} costs ${cost ? `${cost.price} per 1M tokens` : 'more'} and uses your ${agentOf(s).name} quota.`, 'Turn on', false)) return;
        change(o, other.value);
      };
      const toggle = el('button', { ...common, className: 'switch', role: 'switch', ariaLabel: all[1].name, ariaChecked: String(on), onclick: flip });
      toggle.title = `${all[1].name}: ${on ? 'on' : 'off'}${cost ? ` (${cost.price} per 1M tokens)` : ''}`;
      return on ? el('span', { className: 'paid' }, all[1].name, toggle) : toggle;
    }
    const button = el('button', { ...common, className: `${o.category ?? ''} ${/^bypass/.test(o.currentValue) ? 'danger' : ''}`, textContent: now?.name ?? o.name });
    if (o.category === 'mode') button.prepend(icon('mode'));
    button.onclick = () => menu(button, all.map((c, i) => ({ label: c.name, detail: c.description, key: String(i + 1), checked: c === now, danger: /^bypass/.test(c.value), run: () => change(o, c.value) })));
    return button;
  };
  $('mode').replaceChildren(...list.filter((o) => o.category === 'mode').map(control));
  $('options').replaceChildren(...list.filter((o) => o.category !== 'mode' && !(o === effort && list.some((x) => x.category === 'model'))).map(control));
}

// ---- Sending ----

const STOP = {
  cancelled: 'Stopped.',
  max_tokens: 'The answer was cut off because it reached the output limit.',
  max_turn_requests: 'Stopped because the step limit was reached.',
  refusal: 'The model declined this request.',
};

async function runLocal(s, name, text) {
  if (name === 'btw' && !text) { dock.open('side'); box.clear(); return; }
  await prepare(s);
  if (name === 'add-dir') { box.clear(); return addFolder(s, text); }
  if (!['usage', 'code-review'].includes(name) && s.empty) throw 'Send a message first.';
  box.clear();
  if (name === 'recover') {
    if (!journal.enabled()) throw 'Turn on Recover session context in Settings first.';
    journal.arm(s);
    talk.note(s, 'A session checkpoint will go with your next message.');
    return;
  }
  if (name === 'usage') dock.open('usage');
  if (name === 'code-review') startReview(s, agents[text?.toLowerCase()] ?? agentOf(s));
  if (name === 'btw') { dock.open('side'); sidePage.ask(s, text); }
  if (name === 'recap') { dock.open('side'); sidePage.ask(s, RECAP, 'Recap this session'); }
  if (name === 'fork') await fork(s, s.steps.at(-1)?.stepId);
  if (name === 'revert') {
    if (!s.steps.length) throw 'There is nothing to revert yet.';
    menu(input, s.steps.toReversed().map((x) => ({ label: x.summary, note: `#${x.stepNumber}`, run: () => revert(s, x.stepId, x.summary) })));
  }
}

/** A copy of the project on a new branch; the result is its working folder. */
async function newTree(home, name) {
  const made = await invoke('worktree_add', { cwd: home, name: name.slice(0, 80) });
  worktrees[made.path.toLowerCase()] = { home, root: made.root, branch: made.branch };
  store.set('worktrees', worktrees);
  return made.path;
}

/** Moves an empty session into a copy of the project on a new branch, with the same choices. */
async function branchOff(s) {
  const home = s.cwd, wanted = keepable(s), agent = agentOf(s), { folders } = s;
  const next = await create(await newTree(home, input.value.trim()), agent);
  await applyOptions(next, wanted);
  if (folders.length) await setFolders(next, folders, []);
  current = null;
  await remove(s).catch(() => {});
  unsent.move(draftKey(s), draftKey(next));
  show(next);
  return next;
}

/** Until the agent is ready, the message waits in the queue. There it also stays when connecting fails, so nothing is lost. */
async function whenReady(s, message) {
  if (s.ready) { await prepare(s); return true; }
  s.queue.push(message);
  refresh();
  await prepare(s);
  // The user removed it, or already sent it some other way.
  if (!s.queue.includes(message)) return false;
  s.queue = s.queue.filter((x) => x !== message);
  return true;
}

function showMovement() { document.body.classList.toggle('still', !store.get('movement', true)); }

/** Sends a text without the message box, so that what is being typed stays. */
function sendText(s, text) {
  return guard(async () => {
    const message = { text, images: [], files: [], blocks: [{ type: 'text', text }] };
    if (!await whenReady(s, message)) return;
    deliver(s, message);
    refresh();
  });
}
let eager = false;
async function submit(queue = false) {
  let s = current;
  // The last words are still on their way, so it is sent once they are there. The stop button only ends dictation, to check the text first.
  if (mic.active()) return mic.stop(() => submit(queue));
  // Enter was pressed while the session was still being prepared: sent as soon as it is ready.
  if (!s && !box.isEmpty()) { if (starting) { eager = true; refresh(); } return; }
  if (!s || box.isEmpty() || s.reading) return;
  s.reading = true;
  try {
    // Before the content is read, so that files mentioned point into the copy.
    if (s.empty && s.apart && !/^\/(usage|add-dir)\b/.test(input.value)) { const old = s; input.readOnly = true; try { s = await branchOff(old); s.reading = true; } finally { old.reading = false; input.readOnly = false; } }
    const message = await box.read();
    const [, local, rest] = message.text.match(/^\/(btw|recap|recover|code-review|fork|revert|usage|add-dir)(?:\s+([^]*))?$/) ?? [];
    if (local) return await runLocal(s, local, rest?.trim());
    if (!scroll.contains(s.log) && s === current) show(s);
    box.clear();
    // More messages can follow while this one waits.
    s.reading = false;
    if (!await whenReady(s, message)) return;
    if (!queue) for (const answer of [...s.asks.values()]) answer.typed?.();
    if (queue && s.busy) s.queue.push(message); else deliver(s, message);
  } catch (error) {
    talk.note(s, String(error), 'error');
  } finally {
    s.reading = false;
    refresh();
  }
}

// After this many automatic turns without a user message, All in One Code stops, so nothing goes on forever.
/** How often an agent may go on in a row without a message from the user. Off unless the user chose a number; then nothing here stops an agent by itself. */
const autoLimit = (s) => (store.get('auto-pause', false) && ['both', agentOf(s).id].includes(store.get('auto-pause-for', 'both')) ? store.get('auto-limit', 10) : Infinity);
/** Answers that were cut off are continued automatically, at most this many times in a row. */
const cutLimit = (s) => (autoLimit(s) === Infinity ? Infinity : 3);
function resumes() { return store.get('resume', true); }

/** Whether the app may still start a turn by itself. */
function mayNudge(s) {
  if (!s.auto || !s.ready || !sessions.has(s.id)) return false;
  if (s.autoTurns < autoLimit(s)) return true;
  pauseAlone(s);
  return false;
}
/** `cut`: a turn was already under way, so the agent is asked to take it up again. */
function pauseAlone(s, cut = false) {
  s.auto = false;
  s.held = [];
  talk.offer(s, `${agentOf(s).name} went on by itself ${s.autoTurns} times in a row, so it is paused to protect your quota. Nothing is lost.`, 'Continue', () => { if (!s.held) return; const news = s.held; goOn(s); if (cut) news.unshift(`${AUTO} ${UNPAUSED}`); if (news.length) nudge(s, news.join('\n\n---\n\n')); else talk.note(s, 'It goes on when there is something new.'); refresh(); });
  bell.needsUser(s, `${agentOf(s).name} is paused`, `It went on by itself ${s.autoTurns} times in a row.`);
}
/** The user wants it to go on, with a message or with the button. */
function goOn(s) { s.auto = true; s.autoTurns = 0; s.held = null; bell.answered(s); }
/** APIs that are watched, by ID: what to do with news about them. */
const watched = new Map();
listen('page-watch', ({ payload: { id, kind, text } }) => { const on = watched.get(id); if (!['started', 'news'].includes(kind)) watched.delete(id); on?.(kind, text); });
const watch = {
  api(about, on) {
    const id = crypto.randomUUID();
    watched.set(id, on);
    invoke('watch_api', { id, ...about }).catch((e) => { watched.delete(id); on('failed', String(e)); });
    return () => { watched.delete(id); invoke('unwatch_page', { id }).catch(() => {}); on('ended'); };
  },
};
/** Sends an automatic message, unless the agent may not go on by itself anymore. */
function nudge(s, text) {
  // News that comes during the pause waits for the user, the latest at most.
  if (!mayNudge(s)) { if (s.held && sessions.has(s.id)) { s.held = [...s.held, text].slice(-5); return true; } return false; }
  deliver(s, { text, auto: true, blocks: [{ type: 'text', text }] });
  return true;
}
/** The user's messages to subagents. */
const post = messenger({
  claude: (s) => !agentOf(s).extras, changed: refresh,
  free: (s) => s.ready && !s.busy && !s.loading && !s.reading && !s.reviewing && !s.queue.length && !s.asks.size && sessions.has(s.id),
  deliver(s, text) { goOn(s); return deliver(s, { text, auto: true, blocks: [{ type: 'text', text }] }); },
});
const wake = waker({
  watch,
  find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; }, tell: (...line) => talk.offer(...line), note: (s, text) => talk.note(s, text),
  // After a restart, the conversation has to be opened first.
  nudge: (s, text, why) => { if (why === 'limit') goOn(s); return (s.ready ? nudge(s, text) : prepare(s).then(() => { if (why === 'limit') goOn(s); return nudge(s, text); }).catch((e) => bell.needsUser(s, `${s.title || 'A session'} could not continue`, String(e)))); },
  changed: refresh, markOf, keep: { load: () => store.get('waits', []), save: (list) => { if (listed) store.set('waits', list); } },
});
/** Files that agents monitor, by ID: what to do with new lines. */
const followed = new Map();
listen('file-lines', ({ payload: { id, lines } }) => followed.get(id)?.(lines));
const monitor = monitors({
  nudge, tell: (...line) => talk.offer(...line), note: (s, text) => talk.note(s, text), busy: (s) => s.busy, changed: refresh,
  async open(s, file, on) {
    const { path, exists, outside: far } = await invoke('follow_target', { folders: [s.cwd, ...s.folders], file }), shown = path.replace(/^\\\\\?\\/, '');
    if (far && !s.files?.has(path)) {
      const me = agentOf(s).name;
      const free = unasked(s);
      if (!free) bell.needsUser(s, `${me} wants to monitor a file`, s.title);
      const yes = free || await confirmAction(`Let ${me} monitor this file?`, [el('pre', { textContent: shown }), 'It is outside this project. The app reads what is added to it, and sends matching lines to the model.'], 'Allow', false).finally(() => bell.answered(s));
      if (!yes) throw 'The user did not allow you to monitor that file.';
      (s.files ??= new Set()).add(path);
    }
    const id = crypto.randomUUID();
    followed.set(id, on);
    await invoke('follow_file', { id, path });
    return { path: shown, exists, stop() { followed.delete(id); invoke('unfollow_file', { id }).catch(() => {}); } };
  },
});
const workflow = workflows({
  nudge, changed: refresh, create: (s) => helpers.create(s, agentOf(s)), run: helpers.run, cancel: helpers.cancel, remove: (x) => remove(x).catch(() => {}),
  async allow(s, title, steps) {
    const me = agentOf(s).name;
    if (silently(s, `${me} runs “${title}” with ${steps.length} helpers. You can follow and stop them under Background tasks.`)) return true;
    bell.needsUser(s, `${me} wants to run a workflow`, title);
    return confirmAction(`Let ${me} run “${title}”?`, [`${steps.length} helpers of ${me} work on it, up to 3 at the same time. Each one uses your ${me} quota like a session of its own. You still approve commands as usual.`,
      el('div', { className: 'plan-steps' }, ...steps.map((x) => el('div', {}, el('span', { textContent: x.title, title: x.task }), el('small', { textContent: [x.changes ? 'may change files' : 'only reads', ...(x.after.length ? [`after ${x.after.map((id) => `“${steps.find((y) => y.id === id).title}”`).join(' and ')}`] : [])].join(' · ') }))))], 'Allow', false).finally(() => bell.answered(s));
  },
});
/** At most a few a minute, so that an agent in a loop does not keep ringing. */
function announceTo(s, { title, text }) {
  const say = (words, isError = false) => ({ content: [{ type: 'text', text: words }], ...(isError ? { isError } : {}) }), what = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100), more = String(text ?? '').trim().slice(0, 300);
  if (!what) return say('Give a title.', true);
  s.told = (s.told ?? []).filter((at) => Date.now() - at < 60_000);
  if (s.told.length >= 3) return say('You already sent three notifications in the last minute. Put the rest in your answer.', true);
  s.told.push(Date.now());
  bell.finished(s, `${agentOf(s).name}: ${what}`, more || s.title);
  talk.note(s, `Notification: ${what}${more ? `. ${more}` : ''}`);
  return say('The user was notified.');
}
/** Everything the server `wake` offers. */
const awake = {
  answer(payload) {
    const s = sessions.get(payload.caller), args = payload.args ?? {};
    if (s && !s.helperOf) {
      if (payload.tool === 'list_waits' || payload.tool === 'cancel_wait') return waitTool(payload.tool, awake.list(s), args.id);
      if (payload.tool === 'monitor') return monitor.start(s, args);
      if (payload.tool === 'stop_monitor') return monitor.drop(s, args);
      if (payload.tool === 'notify_user') return announceTo(s, args);
      if (payload.tool === 'workflow') return workflow.start(s, args);
    }
    return wake.answer(payload);
  },
  stop(s) { wake.stop(s); monitor.stop(s); workflow.stop(s); talks.watchers.stop(s); },
  /** What it waits for, to show under Background tasks. */
  list: (s) => [...wake.list(s), ...monitor.list(s), ...talks.watchers.list(s)],
};
const secrets = envCards({
  invoke, guard, nudge, find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; }, nameOf: (s) => agentOf(s).name, card: (s, parts) => talk.secrets(s, parts),
  notify: (s, what) => bell.needsUser(s, `${agentOf(s).name} needs something from you`, what), answered: (s) => bell.answered(s), saved: () => { changes.soon(); dock.reload(); },
});
const notebook = sharedNotes({
  invoke, find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; }, nameOf: (s) => agentOf(s).name, tell: (...line) => talk.offer(...line), note: (s, text) => talk.note(s, text), changed: () => { env.recount(); refresh(); },
});
const extraTools = appTools({
  recall: journal.recall,
  find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; },
  locate: async (s, file) => { const { path, exists } = await invoke('follow_target', { folders: [s.cwd, ...s.folders], file }); return { path: path.replace(/^\\\\\?\\/, ''), exists }; },
  async show(s, path, caption) {
    const image = /\.(png|jpe?g|gif|webp)$/i.test(path) ? await invoke('read_image', { path }).catch(() => null) : null;
    talk.file(s, { path, caption, image, open: () => { select(s).then(() => dock.openFile(path)); } });
    if (s === current) scroll.scrollTop = scroll.scrollHeight;
  },
  draw(s, name, args) { talk.visual(s, name, args); if (s === current) scroll.scrollTop = scroll.scrollHeight; },
  async slides(s, args) {
    const { deck, text, image } = await decks.answer(args, async (file) => { const { path, exists } = await invoke('follow_target', { folders: [s.cwd, ...s.folders], file }); return { path: path.replace(/^\\\\\?\\/, ''), exists }; });
    if (deck && !(s.decks ??= new Set()).has(deck.id)) { s.decks.add(deck.id); talk.offer(s, `Slides: ${deck.title}`, 'Open', () => guard(() => decks.open(deck.id))); if (s === current) scroll.scrollTop = scroll.scrollHeight; }
    return { text, image };
  },
  async mindmap(s, args) {
    const { map, text } = await maps.answer(args);
    if (map) { talk.offer(s, `Mind map: ${map.title}`, 'Open', () => guard(() => maps.open(map.id))); if (s === current) scroll.scrollTop = scroll.scrollHeight; }
    return text;
  },
  terminal: (s, lines) => shells.read(s.cwd, lines),
  services: (s, action, name) => serve.tool(s, action, name),
});
/** The steps of the current session, in sight above the message box while they are not done. */
function drawProgress(s) {
  const box = $('progress'), list = s?.todo?.entries ?? [], done = list.filter((e) => e.status === 'completed').length, now = list.find((e) => e.status === 'in_progress') ?? list.find((e) => e.status === 'pending');
  box.hidden = !now;
  if (!now) return;
  const key = JSON.stringify([s.id, s.todo]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.querySelector('summary').replaceChildren(el('b', { textContent: `${done}/${list.length}` }), el('span', { textContent: now.content, title: now.content }), icon('down'));
  box.querySelector('ul').replaceChildren(...list.map((e) => el('li', { className: e.status }, el('i', {}, ...(e.status === 'completed' ? [icon('check')] : [])), el('span', { textContent: e.content }))));
}
const speaks = speaker({
  invoke, find: (id) => { const s = sessions.get(id); return s?.helperOf ? null : s; },
  async allow(s, { server, language: name, path }) {
    const me = agentOf(s).name;
    if (silently(s, `${me} uses ${server}, the language server for ${name}.`)) return true;
    bell.needsUser(s, `${me} wants to start ${server}`, s.title);
    return confirmAction(`Let ${me} use ${server}?`, [`It is the language server for ${name}, installed on this computer. It reads this project so that ${me} can find definitions, uses and errors precisely.`, el('pre', { textContent: path }), 'It can use several hundred MB of memory. It stops by itself after 5 minutes without a question.'], 'Allow', false).finally(() => bell.answered(s));
  },
});
/** A background command ended by itself: tell the agent, together with others that ended at about the same time. */
function announce(s, task) {
  if (agentOf(s).continuesAlone) return;
  s.exited = Date.now();
  if (!s.auto || (task.kind !== 'agent' && !s.busy && agentOf(s) === agents.devin && wakes())) return;
  s.finished.push(task);
  clearTimeout(s.timer);
  // Newer Devin versions usually wake up by themselves. Telling them from here is only for when they do not.
  const patient = agentOf(s) === agents.devin && wakesItself(versions.devin);
  s.timer = setTimeout(tell, 1500);
  function tell() {
    if (patient && !s.busy && Date.now() - s.exited < PATIENCE) { s.timer = setTimeout(tell, PATIENCE); return; }
    const list = s.finished.splice(0);
    const output = (t) => (t.kind === 'agent' ? t.summary : ((s.tools.get(t.call)?.data ?? s.kept?.get(t.call))?.content ?? []).map((c) => c.content?.text ?? '').join('\n'));
    const text = report(list.map((t) => ({ kind: t.kind, id: t.id, command: t.command, code: t.code, output: output(t) })));
    nudge(s, text);
  }
}

// ---- Turns the agent starts by itself ----

const versions = {}, PATIENCE = store.get('patience', 10_000);
const readVersion = (agent) => invoke('agent_version', { agent: agent.id }).catch(() => null).then((version) => (versions[agent.id] = version));
/** This version of Devin has been seen waking up by itself. */
function wakes() { return Boolean(versions.devin) && store.get('devin-wakes', null) === versions.devin; }

function aloneBegin(s) { s.alone = true; s.running++; s.lastText = ''; talk.begin(s); refresh(); }
function aloneEnd(s, quiet = false) {
  if (!s.alone) return;
  clearTimeout(s.calm);
  s.alone = false;
  s.running--;
  if (s.busy) return;
  talk.finish(s);
  s.unread = !scrollerOf(s);
  if (s === current) { changes.soon(); dock.reload(); }
  const next = quiet ? null : pull(s);
  if (next) deliver(s, next); else if (!quiet) tellUser(s, 'end_turn', null);
  refresh();
}
/** Devin does not announce the start and end of a turn it begins itself, so both are recognized by its activity. */
function stir(s, u) {
  if (agentOf(s) !== agents.devin || s.loading) return;
  // Output of a command still running in the background is no sign that Devin is working.
  if (u.toolCallId && [...s.tasks.values()].some((t) => t.call === u.toolCallId)) return;
  if (!s.alone) {
    if (s.running || !s.exited || Date.now() - s.exited > 90_000 || !['agent_message_chunk', 'agent_thought_chunk', 'tool_call'].includes(u.sessionUpdate)) return;
    if (versions.devin) store.set('devin-wakes', versions.devin);
    clearTimeout(s.timer);
    s.finished = [];
    talk.note(s, 'Devin continued by itself after a background task finished.');
    aloneBegin(s);
  }
  s.exited = Date.now();
  clearTimeout(s.calm);
  const rest = () => { if (s.asks.size) s.calm = setTimeout(rest, 4000); else aloneEnd(s); };
  // After an answer it is usually really over; after another step there is more to come.
  s.calm = setTimeout(rest, u.sessionUpdate === 'agent_message_chunk' ? 4000 : 45_000);
}

// ---- The end of a turn ----

const turnsOf = turnStore(store), spoken = reader(language);
const turnLook = turnView({
  speak: spoken, fork, pins: { toggle: (s, answer) => notes.toggle(s, answer) },
  aside(s, answer) { if (s !== current) select(s); dock.open('side'); sidePage.about({ s, name: `Message from ${agentOf(s).name}`, quote: quoted(agentOf(s).name, textIn(s, answer)) }); },
  openFile: (s, path) => { panel('side'); dock.openFile(/^([a-z]:|[\\/])/i.test(path) ? path : `${s.cwd}\\${path.replaceAll('/', '\\')}`); },
  openChanges: () => dock.open('changes'),
  swap: (s, turn, drawn) => guard(async () => {
    if (s.busy) throw `Stop ${agentOf(s).name} before changing its files.`;
    const args = { cwd: s.cwd, session: markOf(s), now: turn.undone ? turn.from : turn.to, back: turn.undone ? turn.to : turn.from };
    const clash = await invoke('turn_swap', { ...args, force: false });
    if (clash.length) {
      const yes = await confirmAction(turn.undone ? 'Replace newer changes?' : 'Undo over newer changes?', ['These files changed again since then. Those newer changes will be lost.', el('div', { className: 'plan-list' }, ...clash.map((path) => el('div', {}, el('code', { textContent: path, title: path }))))], turn.undone ? 'Redo anyway' : 'Undo anyway');
      if (!yes) return;
      await invoke('turn_swap', { ...args, force: true });
    }
    turn.undone = !turn.undone;
    turnsOf.put(markOf(s), turn);
    drawn();
    changes.soon();
    dock.reload();
  }),
});
const textIn = (s, node) => (node.matches('.message') ? s.said.get(node.querySelector('.user')) : node.raw?.text) ?? node.innerText;
/** The message a node belongs to: itself, or the last one above it. */
const messageOf = (node) => { while (node && !node.matches('.message')) node = node.previousElementSibling; return node; };
/** Can arrive just before its turn counts as finished. */
function showHint(s) {
  const text = s.hint;
  s.hint = null;
  if (text) talk.suggest(s, text, (x, now) => { box.clear(); box.insert(x); if (now) submit(); });
}
const messagesIn = (s) => (s.hidden ?? 0) + s.log.querySelectorAll('.message').length;
const stepOf = (message) => message?.querySelector('.user')?.dataset.step;

/** Records the project before the agent works. A project that is slow to record must not hold up the message. */
async function openTurn(s) {
  await s.closing;
  const known = new Set(s.tools.keys()), shot = invoke('turn_start', { cwd: s.cwd, session: markOf(s) }).catch(() => null);
  const from = await Promise.race([shot, new Promise((r) => setTimeout(() => r(null), 4000))]);
  s.turn = { from, known, key: markOf(s) };
  if (from) turnsOf.room(s.turn.key, s.turn.key);
}
/** The card and its buttons are inserted in their place, even when the next message was already sent. */
function closeTurn(s) {
  const turn = s.turn, message = [...s.log.querySelectorAll('.message')].at(-1), at = Date.now(), n = messagesIn(s);
  s.turn = null;
  if (!turn || !message) return;
  const nodes = [...s.log.children].slice([...s.log.children].indexOf(message) + 1), last = nodes.at(-1) ?? message, answer = nodes.findLast((x) => x.matches('.agent'));
  const tools = [...s.tools].filter(([id]) => !turn.known.has(id)).map(([, t]) => t.data);
  s.closing = (async () => {
    const end = turn.from ? await invoke('turn_end', { cwd: s.cwd, session: turn.key, from: turn.from }).catch(() => null) : null;
    const record = { n, at, files: end ? end.files : fromTools(tools, s.cwd), ...(end ? { from: turn.from, to: end.to } : {}) };
    if (!sessions.has(s.id)) return;
    turnsOf.put(markOf(s), record);
    s.past?.seal();
    talk.after(s, last, ...(record.files.length ? [turnLook.card(s, record)] : []), ...(answer ? [turnLook.foot(s, answer, at, () => stepOf(message))] : []));
  })().catch(() => {});
}
/** For turns drawn from the history: the recorded card, and the buttons below every answer. `nodes` grows along. */
function dress(s, nodes, offset) {
  const box = el('div');
  box.append(...nodes);
  dressIn(s, box, offset);
  nodes.splice(0, Infinity, ...box.children);
}
function dressIn(s, box, offset) {
  const records = new Map(turnsOf.of(markOf(s)).map((t) => [t.n, t])), parts = [];
  for (const node of box.children) { if (node.matches('.message')) parts.push([node]); else parts.at(-1)?.push(node); }
  parts.forEach((nodes, i) => {
    const record = records.get(offset + i + 1), answer = nodes.findLast((x) => x.matches('.agent')), last = nodes.findLast((x) => !x.matches('.note, .offer, .switched')) ?? nodes[0];
    last.after(...(record?.files.length ? [turnLook.card(s, record)] : []), ...(answer ? [turnLook.foot(s, answer, record?.at, () => stepOf(nodes[0]))] : []));
  });
}

/** Stops the work and starts on `message`, wherever it was in the queue. The rest of the queue keeps waiting. */
async function replaceWork(s, message) {
  for (const x of s.queue) delete x.next;
  message.next = true;
  refresh();
  await stop(s);
  // Usually the end of the stopped turn sends it. A turn the agent began by itself has no such end.
  if (!s.busy) sendNext(s);
}
function sendNext(s) {
  const message = s.queue.find((x) => x.next);
  if (!message) return false;
  delete message.next;
  s.queue = s.queue.filter((x) => x !== message);
  deliver(s, message);
  return true;
}

/** When the limit that stopped this session is reset, or null when that is not known. */
function limitOver(s) {
  const full = (limitsFor(s) ?? []).filter((x) => x.percent >= 100 && x.resets).map((x) => x.resets), at = Math.max(s.limitedUntil ?? 0, ...full);
  return at > Date.now() && at < Date.now() + 8 * 86_400_000 ? at : null;
}
/** Whose room it is: see room.js. */
const place = (s) => ({ agent: agentOf(s).id, model: s.options.find((o) => o.id === 'model')?.currentValue ?? '', id: s.id });
async function deliver(s, message) {
  s.running++;
  const ticket = journal.begin(s, message);
  if (!message.auto) { s.cuts = 0; s.comebacks = 0; wake.forget(s); }
  if (message.auto) s.autoTurns++;
  else { goOn(s); s.hops = message.hops ?? 0; }
  if (s.empty) { const typed = draftKey(s); s.empty = false; if (s === current) unsent.move(typed, draftKey(s)); unused.remove(s.id); s.title ||= (message.text || 'Attachment').slice(0, 80); trail.list.splice(++trail.at, Infinity, s.id); }
  s.updatedAt = new Date().toISOString();
  s.outside = false;
  if (marked('archived', s)) setMark('archived', s, false);
  s.past ??= past();
  s.usedAt = s.seenAt = Date.now();
  s.asleep = false;
  for (const block of message.blocks) if (block.type === 'text' || block.type === 'image') s.past.add({ sessionUpdate: 'user_message_chunk', content: block, at: message.at ??= Date.now(), _meta: { mark: message.mark ??= crypto.randomUUID() } });
  if (message.auto) talk.note(s, describe(message.text)); else talk.user(s, message);
  talk.begin(s);
  { const box = scrollerOf(s); if (box) box.scrollTop = box.scrollHeight; }
  refresh();
  s.lastText = '';
  let reason = null, failed = null;
  s.halt = false;
  s.hint = null;
  try {
    // A message sent right after the first one must not overtake it while the files are being recorded.
    if (!message.auto && message.blocks.every((b) => b.type === 'text')) { s.unsent = message.text; keepTurns(); }
    if (s.running === 1) { s.opening = Promise.all([openTurn(s), ticket?.note]).then(() => { s.openedAt = Date.now(); }); await s.opening; }
    // Two calls to the app at the same moment can arrive in either order.
    else { await s.opening; if (Date.now() - s.openedAt < 150) await new Promise((r) => setTimeout(r, 150)); }
    // Devin merges a message sent while it works into the running turn.
    const blocks = ticket ? await journal.blocks(s, message, ticket) : message.blocks;
    const answer = invoke('prompt', { session: s.id, blocks, side: false, link: s.link?.id ?? null, room: s.link?.pending ? roomOf(store.get('rooms', {}), place(s)) : null });
    // A moment later the agent has it.
    setTimeout(() => { s.unsent = null; keepTurns(); }, 300);
    // Stopped while the project was being recorded: the message still reaches the agent, which then stops.
    if (s.halt) setTimeout(() => invoke('cancel', { session: s.id }).catch(() => {}), 150);
    reason = (await answer).stopReason;
    if (s.link) s.link.pending = false;
  } catch (error) {
    failed = String(error);
    s.auto = false;
    if (/auth login|Muse is not connected/.test(failed)) { const agent = agentOf(s); accounts.delete(agent.id); talk.offer(s, `${agent.name} needs you to sign in.`, 'Sign in', () => signIn(agent)); }
    talk.note(s, String(error), 'error');
    if (outOfQuota(failed)) {
      const due = limitOver(s);
      if (due && store.get('wait-out', true) && !s.helperOf) { s.resumes = due; wake.resumeAt(s, due + 60_000, message.auto ? '' : (message.text ?? '').slice(0, 4000)); }
      const other = otherThan(agentOf(s)), images = message.images?.length ? '\n[The user attached an image that could not be passed on. Ask for it if you need it.]' : '';
      talk.offer(s, `${agentOf(s).name} is out of quota.`, `Continue with ${other.name}`, () => switchAgent(s, other, message.auto ? null : (message.text || 'See the attachment.') + images));
    }
  }
  s.running--;
  const accepted = !failed && !['cancelled', 'refusal'].includes(reason);
  journal.finish(s, ticket, accepted);
  if (ticket?.sent && accepted) talk.note(s, 'Included a checkpoint from this session.');
  if (accepted && /^\/compact(?:\s|$)/.test(message.text) && journal.arm(s)) talk.note(s, 'A session checkpoint will go with your next message.');
  if (s.alone && agentOf(s) === agents.devin) aloneEnd(s, true);
  if (s.busy) return { reason, failed };
  s.approved = null;
  talk.finish(s);
  const cut = ['max_tokens', 'max_turn_requests'].includes(reason) && !failed;
  s.cuts = cut ? (s.cuts ?? 0) + 1 : 0;
  const onward = cut && resumes() && s.cuts <= cutLimit(s) && !s.queue.length;
  if (STOP[reason] && !onward) talk.note(s, STOP[reason]);
  closeTurn(s);
  showHint(s);
  if (s === current) { changes.soon(); dock.reload(); }
  if (onward) { const text = resume(s.cuts, reason); return deliver(s, { text, auto: true, blocks: [{ type: 'text', text }] }); }
  if (cut && s.cuts > cutLimit(s) && !s.queue.length) talk.offer(s, `${agentOf(s).name} hit the limit ${s.cuts} times in a row. It may be going around in circles; a smaller or clearer request often helps.`, 'Continue anyway', () => { s.cuts = 0; const text = resume(2, reason); deliver(s, { text, auto: true, blocks: [{ type: 'text', text }] }); });
  if (!failed && sendNext(s)) return { reason, failed };
  for (const x of s.queue) delete x.next;
  // The queue is held when this turn was stopped or failed, so the user decides.
  const next = !failed && reason !== 'cancelled' ? pull(s) : null;
  if (next) { deliver(s, next); return { reason, failed }; }
  s.usedAt = Date.now();
  if (s.usage?.used && !s.shrunk) store.set('rooms', measured(store.get('rooms', {}), { ...place(s), used: s.usage.used, size: s.usage.size }));
  if (s.usage?.used && !s.shrunk) store.set('sizes', sized(store.get('sizes', {}), markOf(s), { used: s.usage.used, at: s.usedAt }));
  s.shrunk = false;
  setTimeout(() => trim(s), 600);
  s.unread = !scrollerOf(s);
  tellUser(s, reason, failed);
  refresh();
  return { reason, failed };
}

function tellUser(s, reason, failed) {
  if (s.helperOf) return;
  const name = s.title || 'Session';
  if (reason === 'cancelled') return;
  if (failed && outOfQuota(failed)) bell.needsUser(s, `${agentOf(s).name} is out of quota`, s.resumes > Date.now() && store.get('wait-out', true) ? `It goes on by itself when the limit ${resetText(s.resumes)}` : `Open to continue with ${otherThan(agentOf(s)).name}`);
  else if (failed) bell.needsUser(s, `${agentOf(s).name} stopped with an error`, failed);
  else if (STOP[reason]) bell.needsUser(s, name, STOP[reason]);
  else if (asksUser(s.lastText)) bell.needsUser(s, `${agentOf(s).name} is asking you`, s.lastText.trim().split(/\n\s*\n/).pop());
  else bell.finished(s, `${agentOf(s).name} finished`, name);
}

// ---- Code review ----

const findingActions = { fix: fixFindings, change: findingsChanged, walk: (review, f) => { dock.open('changes'); changes.walk(f); } };
function findingsChanged(review) { review.paint?.(); changes.refresh(); }
function fixFindings(review, list) {
  const s = [...sessions.values()].find((x) => x.review === review);
  if (!s) return;
  for (const f of list) f.state = 'sent';
  findingsChanged(review);
  guard(async () => { await prepare(s); const text = fixText(list, review.who), message = { text, blocks: [{ type: 'text', text }] }; if (s.busy) s.queue.push(message); else deliver(s, message); refresh(); });
}
/** Reviewed by a new session that has not seen the conversation; that session is deleted afterwards. */
function startReview(s, agent = agentOf(s)) {
  return guard(async () => {
    if (s.reviewing) throw 'A review is already running.';
    if (s.busy) throw `Wait until ${agentOf(s).name} is done, so the files do not change during the review.`;
    await prepare(s);
    const files = await changes.patches();
    if (!files.length) throw 'There are no changes to review.';
    const id = `r${Date.now()}`, task = { kind: 'agent', id, call: null, command: `Code review by ${agent.name}`, task: `Look for problems in ${files.length} changed ${files.length === 1 ? 'file' : 'files'}.`, profile: 'Review', model: '', background: false, parent: null, start: Date.now(), end: null, code: null, stopping: false, summary: '', view: null };
    let x = null, stopped = false;
    Object.defineProperty(task, 'cancel', { value: () => { stopped = true; if (x) helpers.cancel(x); }, enumerable: false });
    s.reviewing = true;
    s.agents.set(id, task);
    talk.note(s, `${agent.name} is reviewing ${files.length} changed ${files.length === 1 ? 'file' : 'files'}. You can follow it under Background tasks.`);
    refresh();
    try {
      x = await helpers.create(s, agent);
      Object.defineProperty(task, 'view', { value: x, enumerable: false });
      refresh();
      if (stopped) throw STOP.cancelled;
      const { reply } = await helpers.run(x, 'ask', reviewRequest(files)), list = parseReview(reply, files);
      if (!list) throw `${agent.name} did not answer in the expected form. Its answer is under Background tasks.`;
      for (const f of list) f.code = files.find((y) => y.path === f.path)?.lines[f.line - 1] ?? '';
      const old = s.review;
      s.review = { who: agent.name, list };
      if (old?.node) old.node.remove();
      s.review.node = reviewCard(s.review, findingActions);
      talk.add(s, s.review.node);
      Object.assign(task, { end: Date.now(), code: 0, summary: list.length ? `${list.length} found.` : 'No problems found.' });
      bell.finished(s, `${agent.name} finished the review`, list.length ? `${list.length} ${list.length === 1 ? 'problem' : 'problems'} found` : 'No problems found');
      if (dock.showing('changes') && s === current) changes.refresh();
    } catch (error) {
      Object.assign(task, { end: Date.now(), code: 1, summary: String(error?.message ?? error) });
      if (stopped) talk.note(s, 'Review stopped.'); else throw error;
    } finally {
      s.reviewing = false;
      // What it did stays visible under Background tasks; the session itself is no longer used.
      if (x) { x.ready = false; remove(x).catch(() => {}); }
      refresh();
    }
  });
}

// ---- Pull request ----

const watcher = pullWatch({
  invoke, store, every: store.get('pull-every', 60_000), find: (mark) => [...sessions.values()].find((s) => markOf(s) === mark) ?? null,
  resting: (s) => !s.busy && !s.loading && !s.reading && !s.reviewing && !s.queue.length && !s.asks.size,
  send: (s, text) => guard(async () => { await prepare(s); deliver(s, { text, blocks: [{ type: 'text', text }] }); }),
  tell(s, text, important) { talk.note(s, text); if (important) bell.needsUser(s, 'Auto-fix stopped', text); },
  archives, archive(s) { if (s === current || s === second) return false; setMark('archived', s, true); setMark('pinned', s, false); refresh(); return true; },
  changed: () => changes.refresh(),
});
function archives() { return store.get('archive-merged', false); }
/** Notes a pull request that was made from this session. */
function ownPull(s, text) { const number = Number(text?.match(/https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/(\d+)/)?.[1]); if (number) watcher.own(markOf(s), { number }); }
function pullMenu(pr, redraw) {
  const s = current, mark = markOf(s), on = watcher.fixing(mark, pr.number), me = agentOf(s).name;
  return [
    { label: 'Auto-fix', detail: `${me} fixes failed checks, conflicts and new review comments, and pushes`, checked: on, run: () => guard(async () => {
      if (!on && !await confirmAction('Turn on auto-fix?', [`While All in One Code is open, it checks pull request #${pr.number} every minute. When a check fails, a conflict appears, or someone who can push to the repository comments, ${me} fixes it in this session, commits, and pushes to ${pr.headRefName}.`, `Each fix uses ${me}’s quota. Permissions stay as they are in this session, so ${me} may ask before it pushes. It stops after 5 tries that do not help.`], 'Turn on', false)) return;
      watcher.turn(mark, pr.number, !on);
    }) },
    { label: 'Merge when ready', detail: 'GitHub merges it once all requirements are met', checked: pr.autoMerge, run: () => guard(async () => {
      if (!pr.autoMerge && !await confirmAction('Merge when ready?', `GitHub merges pull request #${pr.number} by itself as soon as its required checks and reviews pass. You can turn this off until then.`, 'Turn on', false)) return;
      await invoke('pr_auto_merge', { cwd: s.cwd, number: pr.number, on: !pr.autoMerge });
      await redraw();
    }) }, '-',
    { label: 'Open on GitHub', run: () => guard(() => invoke('open_url', { url: pr.url })) }];
}

// ---- Switching agents ----

/** The other agent continues this session. `unfinished`: a message the previous agent did not get to. */
function switchAgent(s, agent, unfinished = null) {
  const from = agentOf(s);
  if (agent === from) return;
  return guard(async () => {
    if (s.busy || s.loading || s.reading) throw `Wait until ${from.name} is done, or stop it first.`;
    const working = [...s.tasks.values(), ...s.agents.values()].filter((t) => t.end === null);
    if (working.length) {
      if (!await confirmAction(`Stop what ${from.name} runs in the background?`, `Only one agent works on the files at a time, so ${working.length === 1 ? `“${working[0].command}” stops` : `${working.length} background tasks stop`} before ${agent.name} takes over.`, 'Stop and switch')) return;
      for (const task of working) { await kill(s, task); if (task.end === null) return; }
    }
    // While switching, no message may reach the old agent.
    s.reading = true;
    s.running++;
    talk.begin(s);
    talk.doing(s, `Handing over to ${agent.name}`);
    refresh();
    try {
      const made = await invoke('switch_agent', { session: s.id, link: s.link?.id ?? null, to: agent.id, about: { cwd: s.cwd, title: s.title, folders: s.folders }, unfinished });
      adopt(s, made);
      talk.finish(s);
      talk.switched(s, made.divider);
      await settle(s, made.created);
    } finally {
      s.reading = false;
      s.running--;
      talk.finish(s);
      refresh();
    }
    if (unfinished) { const text = `Continue where ${from.name} stopped.`; deliver(s, { text, blocks: [{ type: 'text', text }] }); }
  });
}

/** Brings the project's files back to when the agents switched. The conversation stays. */
function restore(s, point) {
  return guard(async () => {
    if (s.busy) throw `Stop ${agentOf(s).name} before restoring files.`;
    const files = await invoke('preview_restore', { link: s.link.id, point });
    if (!files.length) throw 'The files are already the same as they were at that moment.';
    const WHAT = { delete: 'Delete', restore: 'Restore', recreate: 'Bring back' };
    const yes = await confirmAction('Restore the files to this moment?', [
      'The files in this project go back to how they were when the agent changed. Your own edits since then go back too. The conversation stays.',
      el('div', { className: 'plan-list' }, el('small', { textContent: 'Files' }), ...files.map((f) => el('div', {}, el('span', { textContent: WHAT[f.kind] }), el('code', { textContent: f.path, title: f.path })))),
    ], 'Restore');
    if (!yes) return;
    const undo = await invoke('restore_files', { link: s.link.id, point });
    talk.offer(s, `${files.length} ${files.length === 1 ? 'file was' : 'files were'} restored.`, 'Undo', () => restore(s, undo));
    changes.soon();
    dock.reload();
  });
}

/** Commands Devin interprets itself must not be preceded by a handover note. */
function settled(s) { if (s.link?.pending) throw `Send ${agentOf(s).name} a message first, so it knows what happened before.`; }

// ---- What only Devin can do ----

function extra(s, name, params = {}) {
  if (!agentOf(s).extras) return invoke('claude_revert', { session: s.id, action: name.replace('revert/', ''), step: params.stepId });
  return invoke('devin_extra', { session: s.id, name, params });
}

/** Holds a small conversation drawn by the same module: a subagent's work, or the side chat. */
function subview(cwd) {
  const v = { cwd, loading: true, folders: [], agents: new Map(), steps: [] };
  talk.reset(v);
  return v;
}

/** Runs a Devin command that is answered directly without a model, without showing it in the conversation. */
async function quiet(s, text, fresh = false) {
  // A newly made agent session is surely not working yet, even when its first message is waiting.
  if ((s.busy && !fresh) || s.capture) throw `Wait until ${agentOf(s).name} is done.`;
  s.capture = { text: '', meta: {} };
  try {
    await invoke('prompt', { session: s.id, blocks: [{ type: 'text', text }], side: false });
    // The answer can arrive just after its turn was declared finished.
    for (let i = 0; i < 20 && !s.capture.text; i++) await new Promise((r) => setTimeout(r, 50));
    return s.capture;
  } finally { s.capture = null; }
}

/** Devin changes folders with its own commands; Claude only when its process starts. */
async function setFolders(s, folders, before = s.folders, fresh = false) {
  if (!agentOf(s).extras) await invoke('claude_folders', { session: s.id, folders });
  else {
    for (const path of folders.filter((x) => !before.includes(x))) { const { text } = await quiet(s, `/add-dir ${path}`, fresh); if (!/^Added/.test(text)) throw text || 'The folder could not be added.'; }
    for (const path of before.filter((x) => !folders.includes(x))) await quiet(s, `/undo-add-dir ${path}`);
  }
  s.folders = folders;
  if (s.link) await invoke('update_link', { link: s.link.id, folders });
  refresh();
}

async function addFolder(s, typed) {
  const path = typed?.replace(/^"|"$/g, '') || await invoke('pick_folder');
  if (!path || path === s.cwd || s.folders.includes(path)) return;
  return guard(() => setFolders(s, [...s.folders, path]));
}

function removeFolder(s, path) { return guard(() => setFolders(s, s.folders.filter((x) => x !== path))); }

/** Reports for the Usage page, in the same shape for both agents. */
async function report1(s, name) {
  if (agentOf(s).extras) return quiet(s, name);
  const get = (subtype) => invoke('claude_control', { session: s.id, request: { subtype } });
  if (name === '/context') return { text: '', meta: { 'cognition.ai/contextUsage': contextOf(await get('get_context_usage')) } };
  const usage = await get('get_usage');
  setLimits(null, limitsOf(usage), limitsKey(s), agentOf(s));
  return { text: '', meta: { 'cognition.ai/sessionStats': { requests: sessionOf(usage) } } };
}

/** Live status from Devin when it is connected; before that from its CLI command. */
async function listConnectors() {
  if (!current && chosen() === agents.muse) return [];
  if (current && !agentOf(current).extras) return current.ready ? connectorsOf(await invoke('claude_control', { session: current.id, request: { subtype: 'mcp_status' } })) : [];
  if (!current?.ready) return (await invoke('devin_info', { kind: 'connectors', cwd: current?.cwd ?? null }).then(parseConnectors)).map((c) => ({ ...c, off: [] }));
  const { servers } = await extra(current, 'mcp/listServers');
  return servers.map((c) => ({ name: c.serverId, enabled: !c.disabled, status: c.connectionStatus, source: c.sourcePath, off: c.disabledTools ?? [], detail: c.serverUrl ?? c.url ?? [c.command, ...(c.args ?? [])].filter(Boolean).join(' ') }));
}

/** "Login" becomes "Login (fork)", then "Login (fork 2)". */
function forkTitle(title) {
  const bare = title.replace(/ \((?:\d+|fork(?: \d+)?)\)$/, ''), taken = new Set([...sessions.values()].map((s) => s.title));
  let next = `${bare} (fork)`;
  for (let n = 2; taken.has(next); n++) next = `${bare} (fork ${n})`;
  return next;
}

function fork(s, stepId) {
  return guard(async () => {
    if (s.link) throw 'A session shared by two agents cannot be forked yet.';
    if (!stepId) throw 'There is nothing to fork yet.';
    if (s.busy) throw `Wait until ${agentOf(s).name} is done.`;
    const { forkedSessionId } = await extra(s, 'revert/forkFromStep', { stepId });
    const made = session(forkedSessionId, s.cwd);
    side.forked(made, s);
    Object.assign(made, { title: forkTitle(s.title), updatedAt: new Date().toISOString(), folders: [...s.folders], named: true });
    invoke('rename_session', { session: made.id, title: made.title }).catch(() => {});
    await select(made);
  });
}

async function revert(s, stepId, text) {
  guard(async () => {
    if (s.busy) throw `Stop ${agentOf(s).name} before reverting.`;
    const plan = await extra(s, 'revert/preview', { stepId });
    const WHAT = { delete: 'Delete', restore: 'Restore', recreate: 'Bring back' };
    const lines = (title, items) => (items.length ? [el('div', { className: 'plan-list' }, el('small', { textContent: title }), ...items)] : []);
    const line = (a, b) => el('div', {}, el('span', { textContent: a }), el('code', { textContent: b, title: b }));
    const short = (path) => (path.toLowerCase().startsWith(s.cwd.toLowerCase() + '\\') ? path.slice(s.cwd.length + 1) : path);
    const yes = await confirmAction('Revert to before this message?', [
      'This message and everything after it leave the conversation, and the files go back to how they were.',
      ...lines('Files', plan.fileActions.map((f) => line(WHAT[f.kind?.type] ?? 'Change', short(f.path)))),
      ...lines('Changed since then; your newer edits may be lost', plan.conflicts.map((c) => line('Conflict', short(c.path ?? '')))),
      ...lines('Cannot be undone', plan.irreversibleWarnings.map((w) => line(w.toolName === 'exec' ? 'Ran' : w.toolName, w.description))),
    ], 'Revert');
    if (!yes) return;
    const { outcomes } = await extra(s, 'revert/execute', { stepId });
    talks.watchers.stop(s);
    await journal.forget(s);
    const failed = outcomes.filter((o) => o.status !== 'success');
    s.ready = false;
    await prepare(s);
    if (box.isEmpty() && s === current && text) box.insert(text);
    changes.soon();
    dock.reload();
    refresh();
    if (failed.length) throw `Some files could not be reverted: ${failed.map((o) => `${short(o.path)}${o.reason ? ` (${o.reason})` : ''}`).join(', ')}`;
  });
}

/** Devin does not accept edited commands from other apps, so the original is refused and the user's version requested instead. */
function runEdited(s, command) {
  s.approved = command;
  const text = `I changed that command before approving it. Run exactly this instead:\n\`\`\`\n${command}\n\`\`\``;
  deliver(s, { text, blocks: [{ type: 'text', text }] });
}

async function handOff(s) {
  if (s.link?.pending) return guard(() => settled(s));
  if (!await confirmAction('Hand off to Devin Cloud?', 'Devin uploads this conversation and your current git branch, then continues the task in a cloud session you can open from any browser. Cloud sessions use your Devin quota.', 'Hand off', false)) return;
  deliver(s, { text: '/handoff', blocks: [{ type: 'text', text: '/handoff' }] });
}

async function kill(s, task) {
  if (task.kind === 'wait') return task.cancel();
  task.stopping = true;
  refresh();
  const stopIt = () => (task.cancel ? task.cancel() : task.helper ? crew.stop(s, task.id) : !agentOf(s).extras ? invoke('claude_control', { session: s.id, request: { subtype: 'stop_task', task_id: task.taskId ?? task.id } }) : task.kind === 'agent' ? extra(s, 'subagent/cancel', { agentId: task.id }) : invoke('kill_task', { session: s.id, task: task.id }));
  // Devin answers "ok" even to commands it does not know, so only the news that the process ended is trusted.
  await guard(async () => {
    try {
      await stopIt();
      for (let i = 0; i < 50 && task.end === null; i++) await new Promise((r) => setTimeout(r, 100));
      if (task.end === null) throw `${agentOf(s).name} could not stop “${task.command}”. It is still running.`;
      task.stopped = true;
    } finally { task.stopping = false; refresh(); }
  });
}

function stop(s) {
  s.halt = true;
  // After the user stopped it, a finished background task must not set the agent going again.
  s.auto = false;
  s.held = null;
  awake.stop(s);
  crew.stop(s);
  for (const answer of [...s.asks.values()]) answer(null);
  if (s.alone && agentOf(s) === agents.devin) { s.exited = 0; aloneEnd(s, true); }
  return invoke('cancel', { session: s.id }).catch((e) => talk.note(s, String(e), 'error'));
}

// ---- Events from the agents ----

/** Draws one update into a small container. */
function draw1(view, u) {
  if (u.sessionUpdate === 'agent_message_chunk') talk.stream(view, 'agent', u.content);
  else if (u.sessionUpdate === 'agent_thought_chunk') talk.stream(view, 'thought', u.content);
  else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') talk.tool(view, u);
  else if (u.sessionUpdate === 'plan') talk.plan(view, u.entries, u.intro);
}

await listen('update', ({ payload: { sessionId, update: u, _meta: about } }) => {
  if (u.sessionUpdate === 'available_commands_update') { commands.set(sessionId, u.availableCommands); return; }
  if (drafting.has(sessionId) && u.sessionUpdate === 'tool_call' && !triedTools.has(sessionId)) {
    triedTools.add(sessionId);
    invoke('cancel', { session: sessionId }).catch(() => {});
    return;
  }
  if (thoughts.has(sessionId)) { if (u.sessionUpdate === 'agent_message_chunk') thoughts.get(sessionId)(u.content?.text ?? ''); return; }
  const s = sessions.get(sessionId);
  // A session just made or just deleted; what matters is already in the answer to `new_session`.
  if (s) receive(s, u, about);
});

function receive(s, u, about) {
  u = withLocalPaths(s.cwd, u);
  if (about?.['cognition.ai/chain'] === 'side') {
    if (s.side && u.sessionUpdate !== 'usage_update') { draw1(s.side, u); sidePage.receive(); }
    return;
  }
  // A quiet command only runs while the agent is not working, so all text that arrives is its answer.
  if (s.capture && u.sessionUpdate === 'agent_message_chunk') {
    // `/context` also reports every subagent; only the main agent is shown.
    if (!ownerOf(u)) { s.capture.text += u.content?.text ?? ''; Object.assign(s.capture.meta, u._meta); }
    return;
  }
  // Reports for the Usage page are not part of the conversation, so they do not show when history loads.
  if (s.loading && isReport(u)) return;
  const helper = trackAgent(s.agents, u, !s.loading);
  if (helper) {
    helper.view ??= subview(s.cwd);
    if (helper.news) {
      const { said, before } = helper.news, v = helper.view;
      delete helper.news;
      // Devin only gives the answer in its summary, which now makes room for the next one.
      if (before.trim() && before.trim() !== v.lastText?.trim()) draw1(v, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: before } });
      talk.stream(v, 'user', { type: 'text', text: said }, crypto.randomUUID());
      post.arrived(helper);
    }
    // Ending while the main agent is idle means nobody is waiting for the result.
    if (helper.end !== null && !s.loading && !agentOf(s).continuesAlone && helper.background && !helper.stopping && !s.busy) announce(s, helper);
    return refresh();
  }
  const owner = ownerOf(u);
  mapUsed(s, u);
  if (owner && u.sessionUpdate !== 'usage_update') {
    const a = s.agents.get(owner);
    if (a) { draw1(a.view, u); if (u.toolCallId && track(s.tasks, { ...a.view.tools.get(u.toolCallId)?.data, ...u }, !s.loading, Date.now(), owner)) refresh(); if (u.sessionUpdate === 'tool_call_update' && u.status === 'completed') { refresh(); if (s === current && !s.loading) { changes.soon(); dock.reload(); } } }
    return;
  }
  if (KINDS.has(u.sessionUpdate)) {
    if (u.sessionUpdate === 'user_message_chunk' && u.content?.text?.startsWith('<handoff id="recovery-')) {
      const text = visiblePrompt(u.content.text);
      if (!text) return;
      u = { ...u, content: { ...u.content, text } };
    }
    if (!s.filling && !s.loading) journal.add(s, u);
    stir(s, u);
    s.past ??= past();
    // What arrives now is said now; what is repeated from earlier gets its time later.
    if (!s.filling) u.at ??= Date.now();
    s.past.add(u);
    // History is recorded first; only its last turns are drawn, once everything has arrived.
    if (s.filling) return note(s, u);
  }
  switch (u.sessionUpdate) {
    // Devin only sends user messages when an old session loads, not for new ones.
    case 'user_message_chunk': return talk.stream(s, 'user', u.content, u._meta?.['cognition.ai/clientMessageId'], u.at);
    case 'agent_message_chunk': return talk.stream(s, 'agent', u.content, null, u.at);
    case 'choices': return talk.choices(s, u.options ?? []);
    case 'agent_thought_chunk': return talk.stream(s, 'thought', u.content);
    case 'tool_call':
    case 'tool_call_update':
      talk.tool(s, u);
      // The mark for the background can come later, without its command.
      const running = [...s.tasks.values()].filter((t) => t.end === null);
      track(s.tasks, { ...s.tools.get(u.toolCallId).data, ...u }, !s.loading);
      if (!s.loading && agentOf(s).continuesAlone) hasAlarm(s, s.tools.get(u.toolCallId).data);
      for (const task of running) if (task.end !== null && !task.stopping && u._meta?.terminal_exit) announce(s, task);
      if (s.tasks.size) refresh();
      if (u.status !== 'completed') return;
      if (!s.loading && /\bgh(\.exe)?\s+pr\s+create\b/.test(s.tools.get(u.toolCallId).data.rawInput?.command ?? '')) ownPull(s, JSON.stringify(s.tools.get(u.toolCallId).data.content ?? ''));
      if (s === current && !s.loading) { changes.soon(); dock.reload(); }
      break;
    case 'plan': return talk.plan(s, u.entries, u.intro);
    case 'config_option_update': s.options = u.configOptions; break;
    case 'agent_switch':
      // What the previous agent still had running was stopped during the switch.
      for (const task of [...s.tasks.values(), ...s.agents.values()]) if (task.end === null) end(task);
      return talk.switched(s, u);
    case 'session_info_update': if (!u.title || s.link || s.named) return; s.title = u.title; break;
    case 'usage_update':
      if (owner || u._meta?.['cognition.ai/subagent_context']) return;
      if (agentOf(s) === agents.devin && !s.capture && journal.usage(s, u, place(s).model)) talk.note(s, 'Context usage dropped sharply. A session checkpoint will go with the next message.');
      s.usage = u;
      break;
    default: return;
  }
  refresh();
}

await listen('permission', ({ payload: { id, params } }) => {
  const s = sessions.get(params.sessionId);
  const reply = (option, command = null) => invoke('answer_permission', { session: params.sessionId, id, option, command }).catch((e) => s && talk.note(s, String(e), 'error'));
  // The call assistant only talks.
  if (thoughts.has(params.sessionId)) return reply(params.options.find((o) => o.kind === 'reject_once')?.optionId ?? null);
  if (!s) return reply(null);
  const command = params.toolCall?._meta?.['cognition.ai/editableCommand'];
  const once = params.options.find((o) => o.kind === 'allow_once');
  if (once && command && command === s.approved) {
    s.approved = null;
    talk.note(s, 'Your edited command was allowed because it matches exactly.');
    return reply(once.optionId);
  }
  // The title usually came with the step, not with the request for permission.
  const step = [s, ...[...s.agents.values()].map((a) => a.view)].map((v) => v?.tools?.get(params.toolCall?.toolCallId)?.data).find(Boolean) ?? {};
  if (once && !command && isOwnTool(params.toolCall?.title ?? step.title, params.toolCall?.kind ?? step.kind, { 'code-map': codeMap.on ? codeMap.harmless ?? [] : [], preview: agentPreview() ? PREVIEW_TOOLS : [], schedule: SCHEDULE_TOOLS, sessions: crossed() ? SESSION_TOOLS : [], computer: operates() ? COMPUTER_TOOLS : [], wake: WAKE_TOOLS, language: LANGUAGE_TOOLS, forms: ENV_TOOLS, app: APP_TOOLS.filter((x) => x !== 'services'), notes: shares() ? NOTE_TOOLS : [], claude: teamwork() ? TEAM_TOOLS : [] })) return reply(once.optionId);
  const main = front(s);
  if (s.helperOf) (s.asking ??= new Set()).add(id);
  talk.ask(main, id, params, (...answer) => { s.asking?.delete(id); return reply(...answer); }, s.helperOf && !agentOf(s).editsCommands ? null : (text) => runEdited(s, text), s);
  bell.needsUser(main, `${agentOf(s).name} needs your permission`, command ? `Run: ${command}` : s.title);
  refresh();
});

await listen('question', ({ payload: { id, params } }) => {
  const s = sessions.get(params.sessionId);
  const reply = (answer) => invoke('answer_question', { session: params.sessionId, id, answer }).catch((e) => s && talk.note(s, String(e), 'error'));
  // Only forms within a session can be shown.
  if (!s || (params.mode ?? 'form') !== 'form') return reply({ action: 'cancel' });
  if (s.helperOf) (s.asking ??= new Set()).add(id);
  talk.question(front(s), id, params, reply);
  bell.needsUser(front(s), `${agentOf(s).name} is asking you`, params.message || s.title);
  refresh();
});

let reading = null;
/** News only Claude sends. */
function claudeNotice(s, name, params) {
  if (name === 'turn') {
    // Claude can start a turn by itself, for example after its background task ends.
    if (params.running && !s.running) {
      aloneBegin(s);
      // Claude wakes itself, so its limit is kept here: the turn that is one too many is stopped.
      if (s.auto !== false && ++s.autoTurns > autoLimit(s)) { s.autoTurns--; invoke('cancel', { session: s.id }).catch(() => {}); pauseAlone(s, true); }
    }
    if (!params.running) aloneEnd(s);
  }
  if (name === 'suggestion') { s.hint = params.text ?? null; if (!s.busy) showHint(s); return; }
  if (name === 'account') s.account = params.account ?? null;
  if (name === 'context') s.usage = { used: params.used, size: s.window ?? 0 };
  if (name === 'cost') { s.window = params.window ?? s.window; if (s.usage) s.usage.size = s.window ?? 0; }
  if (name === 'mode' && s.options.find((o) => o.id === 'mode')?.currentValue !== params.mode) invoke('claude_mode_changed', { session: s.id, mode: params.mode });
  if (name === 'rate_limit' && params.status === 'rejected' && params.resetsAt) s.limitedUntil = params.resetsAt * 1000;
  if (name === 'rate_limit') { setLimits(s, freshen(limitsFor(s), params)); const text = limitText(params); if (text && s.limit !== text) talk.note(s, text, 'error'); s.limit = text; }
  if (name === 'ask_canceled') s.asks.get(params.id)?.(null);
  if (name === 'compacted') { const { [markOf(s)]: _, ...rest } = store.get('sizes', {}); store.set('sizes', rest); store.set('rooms', measured(store.get('rooms', {}), { ...place(s), used: 0, size: 0 })); s.usage = null; s.shrunk = true; }
  if (name === 'compacted') talk.note(s, 'The conversation was summarized to free up context.' + (journal.arm(s) ? ' A session checkpoint will go with the next message.' : ''));
  if (name === 'retry') talk.doing(s, `Trying again (${params.attempt} of ${params.max})`);
  if (name === 'agent_task') { const a = s.agents.get(params.agent); if (a) Object.assign(a, { taskId: params.task, background: true }); }
  refresh();
}

await listen('notice', ({ payload: { name, params } }) => {
  if (name === 'codex/limits') { const rate = params.rateLimits; if (rate?.limitId && rate.limitId !== 'codex') return; const s = [current, second, ...sessions.values()].find((x) => x && agentOf(x) === agents.codex); if (s) setLimits(s, codexLimits(rate, limits.codex)); return; }
  if (name === 'claude/account') accountOfSession.set(params.sessionId, params.account);
  if (name.startsWith('claude/')) { const s = sessions.get(params.sessionId); if (s) claudeNotice(s, name.slice(7), params); return; }
  if (name === 'revert/stepsUpdated') {
    const s = sessions.get(params.sessionId);
    if (!s) return;
    // In a combined session, revert may only go back to where this agent took over.
    const from = s.link ? params.steps.findIndex((x) => x.summary?.startsWith(`<handoff id="${s.link.handoff.id}"`)) : -1;
    const steps = !s.link ? params.steps : from < 0 ? [] : params.steps.slice(from + 1);
    s.steps = steps.map((x) => {
      if (!x.summary?.startsWith('<handoff id="recovery-')) return x;
      const text = visiblePrompt(x.summary);
      return { ...x, summary: text && text !== x.summary ? text : 'Message with session checkpoint' };
    });
    talk.mark(s);
    return;
  }
  if (name === 'mcp/serversChanged') { clearTimeout(reading); reading = setTimeout(() => env.loadConnectors().then(() => env.draw(current)), 600); return; }
  if (params?.serverName && name !== 'mcp/authorizationPending') env.needsSignIn(params.serverName, name === 'mcp/authorizationRequired');
});

await listen('closed', ({ payload }) => {
  for (const s of sessions.values()) {
    // Claude uses one process per session; Devin one for all of them.
    if (payload?.devin === undefined ? s.id !== payload : !agentOf(s).extras || placeKey(s.cwd) !== payload.devin) continue;
    // Its process was closed on purpose because it was idle; the conversation is still ready to use.
    if (s.asleep) continue;
    s.ready = false;
    for (const task of [...s.tasks.values(), ...s.agents.values()]) end(task);
    for (const answer of [...s.asks.values()]) answer(null);
  }
  refresh();
});

const back = () => { focused = true; touched = Date.now(); bell.back(); };
await listen('tauri://blur', () => { focused = false; });
// Windows sometimes signals focus although the window was not opened, for example when a notification closes.
await listen('tauri://focus', async () => { if (await appWindow.isFocused() && !await appWindow.isMinimized()) { back(); if (outside.status === 'ready' && Date.now() - outsideAt > 60_000) loadOutside(); } });
for (const kind of ['pointerdown', 'keydown', 'wheel']) addEventListener(kind, back, { capture: true, passive: true });
// Browsers also send false movement when content under the cursor changes; those have no distance.
addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) back(); }, { capture: true, passive: true });
await listen('ring', () => bell.ring());
await listen('open-session', ({ payload }) => { if (payload === 'scheduled') return openScheduled(); if (payload === 'whatsapp') return guard(() => talks.open()); const s = sessions.get(payload); if (s) select(s); });

await listen('agent-call', async ({ payload }) => { const result = await (async () => ({ whatsapp: talks, preview: browser, schedule: planner, sessions: links, computer: desk, wake: awake, language: speaks, forms: secrets, notes: notebook, app: extraTools }[payload.kind] ?? crew).answer(payload))().catch((e) => ({ content: [{ type: 'text', text: `All in One Code could not do this: ${e?.stack ?? e}` }], isError: true })); invoke('agent_reply', { id: payload.id, result }); });
await listen('dev-server', ({ payload }) => browser.heardServer(payload));
await listen('code-map', ({ payload }) => mapped(payload));

await listen('terminal-exit', ({ payload: [id, code] }) => shells.ended(id, code));

await listen('tauri://drag-drop', ({ payload }) => { if (talks.dropping(false)) talks.drop(payload.paths); else if (current) box.addPaths(payload.paths); });
await listen('tauri://drag-enter', () => talks.dropping(true));
await listen('tauri://drag-leave', () => talks.dropping(false));

// ---- Buttons ----

function panel(name) {
  for (const id of ['environment', 'side']) {
    $(id).hidden = id !== name;
    $(`toggle-${id}`).ariaPressed = String(id === name);
  }
  store.set('panel', name);
  if (name !== 'side') { dock.collapse(); $('toggle-code').ariaPressed = 'false'; }
  refresh();
}
const togglePanel = (name) => { panel($(name).hidden ? name : null); if (name === 'side' && !$('side').hidden) dock.start(); };

function toggleSidebar(hidden = !document.body.classList.contains('no-sidebar')) {
  document.body.classList.toggle('no-sidebar', hidden);
  store.set('no-sidebar', hidden);
}

/** The sidebar's edge can be dragged, moved with the arrow keys, and put back with a double click. */
const edge = el('div', { id: 'sidebar-grip', role: 'separator', ariaOrientation: 'vertical', ariaLabel: 'Width of the sidebar', title: 'Drag to change the width. Double-click for the usual width', tabIndex: 0 });
function sidebarWidth(wide) {
  const next = Math.round(Math.max(190, Math.min(wide, 640, innerWidth * 0.5)));
  document.body.style.setProperty('--sidebar', `${next}px`);
  edge.ariaValueNow = String(next);
  return next;
}
const usualWidth = 248;
let sidebarWide = store.get('sidebar', usualWidth);
sidebarWidth(sidebarWide);
document.querySelector('aside').append(edge);
edge.onpointerdown = (e) => {
  if (e.button) return;
  e.preventDefault();
  edge.setPointerCapture(e.pointerId);
  const from = e.clientX - edge.parentNode.offsetWidth;
  edge.classList.add('on'); document.body.classList.add('widening');
  edge.onpointermove = (m) => { sidebarWide = sidebarWidth(m.clientX - from); };
  edge.onlostpointercapture = () => { edge.onpointermove = null; edge.classList.remove('on'); document.body.classList.remove('widening'); store.set('sidebar', sidebarWide); };
};
edge.ondblclick = () => { sidebarWide = sidebarWidth(usualWidth); store.set('sidebar', sidebarWide); };
edge.onkeydown = (e) => { const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (!by) return; e.preventDefault(); sidebarWide = sidebarWidth(sidebarWide + by); store.set('sidebar', sidebarWide); };
addEventListener('resize', () => sidebarWidth(sidebarWide));

function setZoom(value) {
  zoom = Math.min(2, Math.max(0.5, Math.round(value * 10) / 10));
  store.set('zoom', zoom);
  dock.follow();
  window.__TAURI__.webview.getCurrentWebview().setZoom(zoom);
}

const search = () => {
  const list = [...sessions.values()].filter((s) => !s.empty && !s.helperOf).sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  // A session shared by two agents has a record with each of them.
  const owners = new Map(list.flatMap((s) => [s.id, ...Object.values(s.link?.parts ?? {})].map((id) => [id, s])));
  return searchDialog({
    rows: list.map((s) => ({ id: s, label: s.title || 'New session', hint: folderName(s.home), run: () => select(s) })),
    async find(query) {
      const found = new Map();
      for (const hit of await invoke('search_sessions', { query })) { const s = owners.get(hit.session), known = found.get(s); if (s) found.set(s, known ? { ...(hit.session === s.id ? hit : known), count: known.count + hit.count } : hit); }
      return found;
    },
    open: (s, hit, words) => guard(async () => {
      await select(s);
      await s.loading;
      s.past?.seal();
      const n = await turnOf(s.past?.count ?? 0, (n) => s.past.read(n, n + 1), hit);
      if (n === null || !await notes.show(s, n, hit, words)) throw 'That message is no longer shown in this conversation.';
    }),
  });
};

const folders = (anchor) => menu(anchor, [
  ...store.get('recent', []).map((x) => ({ label: folderName(x), note: placeOf(x)?.name, hint: x, icon: placeOf(x) ? 'monitor' : 'folder', checked: x === folder(), run: () => startIn(x) })),
  ...(store.get('recent', []).length ? ['-'] : []), { label: 'No project', icon: 'note', detail: 'For a quick question. The session gets an empty folder of its own', checked: folder() === loose, run: () => startIn(loose) }, { label: 'Open folder…', icon: 'plus', run: pickFolder }, { label: 'Open in WSL or over SSH…', icon: 'monitor', run: pickElsewhere }]);

const transcript = async (s) => { while (s.hidden) await older(s); return written(s); };
const written = (s) => [...s.log.children].map((n) => (n.matches('.message') ? `## You\n\n${n.querySelector('.text').innerText}` : n.matches('.agent') ? n.innerText : n.matches('.switched') ? `---\n\n${n.querySelector('span').innerText}` : n.matches('.group') ? `_${n.querySelector('summary').innerText.trim()}_` : '')).filter(Boolean).join('\n\n');

const more = (anchor) => menu(anchor, [
  { label: 'Settings', icon: 'gear', run: () => openSettings() }, { label: 'View', sub: () => Object.entries(VIEWS).map(([id, [label, detail]]) => ({ label, detail, checked: store.get('view', 'normal') === id, run: () => setView(id) })) }, '-',
  { label: 'WhatsApp', icon: 'bubble', run: () => guard(() => talks.open()) }, { label: 'Mind map', icon: 'share', run: () => guard(() => maps.open()) }, { label: 'Slides', icon: 'monitor', run: () => guard(() => decks.open()) }, { label: 'Task manager', icon: 'pulse', run: () => manager.open() }, { label: 'Call assistant', icon: 'headset', run: openAssist }, { label: 'Usage', icon: 'chart', run: () => openUsage() }, { label: 'Services', detail: 'Docker containers and dev servers', run: () => { scroll.replaceChildren(serve.page()); scroll.scrollTop = 0; } }, { label: 'Plugins', run: () => openPage('plugins') }, { label: 'Rules', run: () => openPage('rules') }, { label: 'Permissions', run: () => openPage('permissions') }, { label: 'Hooks', run: () => openPage('hooks') }, { label: 'Keyboard shortcuts', note: 'Ctrl+/', run: () => openShortcuts() }, '-',
  { label: `Zoom in (${Math.round(zoom * 100)}%)`, run: () => setZoom(zoom + 0.1) }, { label: 'Zoom out', run: () => setZoom(zoom - 0.1) }]);

$('new').onclick = () => startIn(folder());
$('search').onclick = search;
$('board').onclick = () => { scroll.replaceChildren(overview.open()); overview.draw(); scroll.scrollTop = 0; };
$('projects').onclick = () => folders($('projects'));
$('folder').onclick = () => folders($('folder'));
$('where').onclick = () => { const s = current; menu($('where'), [
  { label: placeOf(s.cwd)?.name ?? 'Local', detail: 'Work in the project folder itself', checked: !s.apart, run: () => { s.apart = false; refresh(); } },
  { label: 'Worktree', detail: 'Work in a separate copy, on a new branch. Files git ignores, such as .env and node_modules, are not copied', checked: s.apart, run: () => { s.apart = true; refresh(); } }]); };
$('agent').onclick = () => menu($('agent'), Object.values(agents).map((x) => ({ label: x.name, checked: x === (current ? agentOf(current) : chosen()), run: () => { if (current && !current.empty) return switchAgent(current, x); store.set('agent', x.id); startIn(folder(), x); } })));
$('skills').onclick = () => openPage('skills');
$('connectors').onclick = () => openPage('connectors');
$('scheduled').onclick = openScheduled;
$('more').onclick = () => more($('more'));
$('app-menu').onclick = () => more($('app-menu'));
$('back').onclick = () => walk(-1);
$('forward').onclick = () => walk(1);
$('toggle-sidebar').onclick = $('show-sidebar').onclick = () => toggleSidebar();
$('toggle-environment').onclick = () => togglePanel('environment');
$('toggle-terminal').onclick = () => shells.toggle();
$('toggle-side').onclick = () => togglePanel('side');
/** The code view and back to the conversation, with the panel as it was before. */
let beforeCode = null;
function codeView() {
  const on = $('side').hidden || !dock.coding();
  if (on && !folder()) return;
  if (on) { beforeCode = $('side').hidden ? store.get('panel', null) : 'side'; panel('side'); }
  dock.code(on);
  if (!on && beforeCode !== 'side') panel(beforeCode);
  $('toggle-code').ariaPressed = String(on);
  if (!on) input.focus();
}
$('toggle-code').onclick = codeView;
$('chapters').onclick = () => { const s = current; menu($('chapters'), notes.list(s)); };
$('title-menu').onclick = () => { const s = current; menu($('title-menu'), actions(s)); };
$('share').onclick = () => {
  const s = current;
  menu($('share'), [
    { label: 'Copy transcript', icon: 'copy', run: async () => clipboard().writeText(await transcript(s)) },
    ...(!agentOf(s).extras ? [] : [{ label: 'Share with your Devin team…', icon: 'share', run: async () => {
      if (s.link?.pending) return guard(() => settled(s));
      if (await confirmAction('Share this session?', 'Devin uploads the conversation and people in your Devin team can open it.', 'Share')) deliver(s, { text: '/share', blocks: [{ type: 'text', text: '/share' }] });
    } }])]);
};
usageCard({ ring: $('usage'), open: () => dock.open('usage'), read: () => ({ ...plan(current), title: ['Plan usage limits', accounts.get(accountKey(agentOf(current), accountNow(agentOf(current))))?.plan].filter(Boolean).join(' · '), used: current?.usage?.size ? current.usage : null }) });
$('attach').onclick = () => menu($('attach'), [
  { label: 'Add files or photos', icon: 'plus', run: async () => box.addPaths(await invoke('pick_files')) },
  { label: 'Mention a file', icon: 'note', run: () => box.start('@') },
  { label: 'Commands and skills', icon: 'skill', run: () => box.start('/') },
  { label: 'Send to several models…', icon: 'agent', detail: 'Compare how they solve it, each in its own copy of the project', run: compareModels },
  { label: 'Add to .env', icon: 'lock', detail: 'Keys and passwords, saved in this project without going through the chat', run: () => secrets.add(folder()) },
  { label: 'Call assistant', icon: 'headset', detail: 'Suggests what you can say while you talk with a client', run: openAssist },
  { label: 'Write down a call', icon: 'mic', detail: 'Google Meet, Zoom, or anything this computer plays', run: () => { dock.open('call'); if (!callPage.on()) callPage.start(); } }]);
$('calling').onclick = () => dock.open('call');
$('composer').onsubmit = (e) => { e.preventDefault(); if (stops()) stop(current); else submit(); };
for (const b of document.querySelectorAll('[data-window]')) b.onclick = () => { unsent.flush(); appWindow[b.dataset.window](); };

/** The next or previous session in the order the sidebar shows. */
function step(by) {
  const rows = [...$('sessions').querySelectorAll('li')].filter((li) => li.querySelector('.open:not(.dim)')), now = rows.findIndex((li) => li.classList.contains('current'));
  if (rows.length) rows[now < 0 ? (by > 0 ? 0 : rows.length - 1) : (now + by + rows.length) % rows.length].querySelector('.open').click();
}
function closePane() {
  if (!$('terminal').hidden && $('terminal').contains(document.activeElement)) return shells.toggle(false);
  if (second) return closeBeside();
  if (!$('side').hidden) return dock.closeTab();
  if (!$('terminal').hidden) shells.toggle(false);
}
function showTab(id) { if (!current) return; if (dock.showing(id, false)) panel(null); else dock.open(id); }
function cycleView() { const all = Object.keys(VIEWS), next = all[(all.indexOf(store.get('view', 'normal')) + 1) % all.length]; setView(next); if (current) talk.note(current, `View: ${VIEWS[next][0]}`); }
function effortMenu() {
  const s = current, effort = s?.options.find((o) => o.category === 'thought_level'), anchor = $('options').querySelector('.model');
  if (effort && anchor) menu(anchor, choices(effort).map((c, i) => ({ label: c.name, key: String(i + 1), checked: c.value === effort.currentValue, run: () => guard(async () => { try { await setOption(s, effort.id, c.value); } finally { shownOptions = null; refresh(); } }) })));
}
const keysOf = shortcuts([
  { group: 'Sessions', keys: ['Ctrl+N'], label: 'New session', run: () => startIn(folder()) },
  { group: 'Sessions', keys: ['Ctrl+K'], label: 'Search sessions', run: search },
  { group: 'Sessions', keys: ['Ctrl+F'], label: 'Find in this session', when: () => !onPage() && Boolean(current) && !current.empty, run: () => finding.open() },
  { group: 'Sessions', keys: ['Ctrl+Tab', 'Ctrl+Shift+]'], label: 'Next session', anywhere: true, repeats: true, run: () => step(1) },
  { group: 'Sessions', keys: ['Ctrl+Shift+Tab', 'Ctrl+Shift+['], label: 'Previous session', anywhere: true, repeats: true, run: () => step(-1) },
  { group: 'Sessions', keys: ['Ctrl+B'], label: 'Show or hide the sidebar', run: () => toggleSidebar() },
  { group: 'Messages', keys: ['Enter'], label: 'Send, also while the agent is working' }, { group: 'Messages', keys: ['Ctrl+Enter'], label: 'Queue until the agent is done' }, { group: 'Messages', keys: ['Shift+Enter'], label: 'New line' },
  { group: 'Messages', keys: ['Escape'], label: 'Stop the agent' },
  { group: 'Messages', keys: ['Ctrl+M'], label: 'Dictate', run: () => mic.toggle() },
  { group: 'Messages', keys: ['Ctrl+S'], label: 'Put the draft aside, or bring it back', when: () => $('composer').contains(document.activeElement), run: () => aside.toggle() },
  { group: 'Messages', keys: ['Ctrl+;'], label: 'Side chat', run: () => showTab('side') },
  { group: 'Messages', keys: ['Ctrl+Shift+M'], label: 'Permission mode', run: () => $('mode').querySelector('button')?.click() },
  { group: 'Messages', keys: ['Ctrl+Shift+I'], label: 'Model', run: () => $('options').querySelector('.model')?.click() },
  { group: 'Messages', keys: ['Ctrl+Shift+E'], label: 'Effort', run: effortMenu },
  { group: 'Panels', keys: ['Ctrl+D'], label: 'Side panel', run: () => togglePanel('side') },
  { group: 'Panels', keys: ['Ctrl+E'], label: 'Code view: the project’s files, to change something by hand', run: codeView },
  { group: 'Panels', keys: ['Ctrl+Shift+D'], label: 'Changes', run: () => showTab('changes') },
  { group: 'Panels', keys: ['Ctrl+Shift+B'], label: 'Preview', run: () => showTab('preview') },
  { group: 'Panels', keys: ['Ctrl+Shift+S'], label: 'Point at an element in the preview', run: () => { if (current) { dock.open('preview'); browser.pick(current.cwd); } } },
  { group: 'Panels', keys: ['Ctrl+`'], label: 'Terminal', anywhere: true, run: () => shells.toggle() },
  { group: 'Panels', keys: ['Ctrl+\\'], label: 'Close the panel you are in', anywhere: true, run: closePane },
  { group: 'View', keys: ['Ctrl+O'], label: 'Change how much of the agent’s work is shown', run: cycleView },
  { group: 'View', keys: ['Ctrl+=', 'Ctrl++', 'Ctrl+Shift+='], label: 'Zoom in', repeats: true, run: () => setZoom(zoom + 0.1) }, { group: 'View', keys: ['Ctrl+-'], label: 'Zoom out', repeats: true, run: () => setZoom(zoom - 0.1) }, { group: 'View', keys: ['Ctrl+0'], label: 'Normal size', run: () => setZoom(0.8) },
  { group: 'View', keys: ['Ctrl+,'], label: 'Settings', run: () => openSettings() }, { group: 'View', keys: ['Ctrl+/'], label: 'This list', run: () => openShortcuts() },
], store);
function openShortcuts() { scroll.replaceChildren(keysOf.page()); scroll.scrollTop = 0; }
const fileMenus = fileMenu({ folder: () => current?.cwd, guard, mention: (path) => { if (current) box.insert(`${mention(path)} `); }, open: (path, line) => { panel('side'); dock.openFile(path, line); }, others: (target) => notes.items(target), more: (target) => dock.treeItems(target) });
/** What applies in every window: shortcuts, the file menu, links, and signs that the user is there. */
function equip(doc) {
  keysOf.attach(doc);
  fileMenus.attach(doc);
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && doc === document && !$('close-page').hidden && !document.querySelector('.menu, .dialog') && !e.target.closest?.('.screens, .page :is(input, textarea, select)')) closePage(); else if (e.key === 'Escape' && current?.busy && !e.target.closest?.('.screens')) stop(current); });
  if (doc !== document) for (const kind of ['pointerdown', 'keydown', 'wheel']) doc.addEventListener(kind, back, { capture: true, passive: true });
  doc.addEventListener('click', followLink);
}
function followLink(e) {
  const link = e.target.closest('a'), copy = e.target.closest('.copy');
  const file = link && linkedFile(link.getAttribute('href'));
  if (file) { e.preventDefault(); fileMenus.follow(file); } else if (link) { e.preventDefault(); guard(() => invoke('open_url', { url: link.getAttribute('href') })); }
  const run = e.target.closest('.run-code');
  // The user has the command in front of them, so the click is their yes.
  if (run) shells.run(run.parentNode.querySelector('code').textContent.trim());
  if (copy) clipboard().writeText(copy.nextSibling.textContent).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); });
}
equip(document);
window.addEventListener('focus', () => { stage.doc = document; });

// ---- Start ----

focused = await appWindow.isFocused();
// Before the first session is made, so that it already comes with them.
showMovement();
added = await invoke('list_claude_accounts').catch(() => []);
if (!added.includes(store.get('claude-account', null))) store.set('claude-account', null);
await invoke('use_claude_account', { account: store.get('claude-account', null), session: null }).catch(() => {});
if (store.get('hide-from-sharing', false)) invoke('hide_from_sharing', { on: true }).catch(() => {});
if (folder()) { starting = chosen(); unsent.use(`new:${folder()}`); show(null, 'Starting a session…', { keepPage: true }); if (!onPage()) input.focus(); }
codeMap = await invoke('code_map', { on: store.get('code-map', true) });
await guard(devices.restore);
await tellPreview();
await invoke('team_for_agents', { on: teamwork() });
await invoke('sessions_for_agents', { on: crossed() });
await invoke('notes_for_agents', { on: shares() });
await invoke('computer_for_agents', { on: operates() });
await invoke('claude_suggestions', { on: suggestions() });
talks.start().catch(() => {});
setZoom(zoom);
toggleSidebar(store.get('no-sidebar', false));
panel(store.get('panel', 'environment'));
env.loadConnectors().then(() => env.draw(current));
Object.values(agents).forEach(readVersion);
invoke('devin_info', { kind: 'models' }).then((text) => { prices = parseModels(text); refresh(); }).catch(() => {});
guard(loadList).then(() => { if (listed) wake.restore((mark) => { const s = [...sessions.values()].find((x) => markOf(x) === mark); if (s) s.auto = true; return s; }); const back = store.get('come-back', null), s = back && [...sessions.values()].find((x) => markOf(x) === back); if (back) store.set('come-back', null); if (s) return select(s, true, { keepPage: true }); }).then(() => { if (listed) takeTurns(); }).then(refresh).then(loadOutside).finally(planner.begin);
const first = (await invoke('initial_folder')) ?? folder(), gone = await fitting.look().catch(() => new Set());
// Only the very first start installs by itself. Later, someone may have left out an agent on purpose.
if (!store.get('set-up', false) && !folder() && gone.size) { starting = null; show(null, 'Choose a project folder to start.'); for (const a of Object.values(agents)) if (!gone.has(a.id)) loadAccount(a); fitting.open(true); }
else if (first) startIn(first, chosen(), { keepPage: true });
else { starting = null; show(null, 'Choose a project folder to start.', { keepPage: true }); }
