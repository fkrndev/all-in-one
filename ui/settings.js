// The settings page.
import { el } from './render.js';
import { icon } from './icons.js';
import { OWN, SOUNDS, forget } from './sounds.js';
import { LANGUAGES } from './dictation.js';
import { agents } from './agents.js';
import { LOOKS } from './themes.js';

export const DEFAULTS = { sound: true, toast: true, repeat: true, same: false, urgent: SOUNDS.urgent[0].id, done: SOUNDS.done[0].id, volume: 0.8 };

export function settings({ devices, get, set, preview, version, updates, theme, setTheme, look: colors, setLook, backdrop, zoom, setZoom, language, setLanguage, hearing, own, codeMap, setCodeMap, watchCodeMap, shares, setShares, agentPreview, setAgentPreview, verifies, setVerifies, pause, resumes, setResumes, continues, setContinues, waitsOut, setWaitsOut, recovers, setRecovers, moves, setMoves, operates, setOperates, archives, setArchives, crossed, setCrossed, teamwork, setTeamwork, outside, setOutside, watchOutside, suggestions, setSuggestions, connect, start, hidden, setHidden, whatsappNotify, setWhatsappNotify }) {
  const item = (title, detail, control) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: title }), el('p', { textContent: detail })), control);
  const toggle = (label, now, change) => {
    const b = el('button', { className: 'switch', role: 'switch', ariaLabel: label, ariaChecked: String(now()) });
    b.onclick = () => { change(!now()); b.ariaChecked = String(now()); sync(); };
    return b;
  };
  const option = (title, detail, key) => item(title, detail, toggle(title, () => get(key), (v) => set(key, v)));

  // One sound for both can be any of them, so the first list then also has those of the second.
  const group = (kind, title) => el('fieldset', { className: 'tunes' }, el('legend', { textContent: title }), ...(kind === 'urgent' ? [...SOUNDS.urgent, ...SOUNDS.done] : SOUNDS.done).map((sound) => {
    const radio = el('input', { type: 'radio', name: kind, value: sound.id, checked: get(kind) === sound.id });
    radio.onchange = () => { set(kind, sound.id); preview(kind, sound.id); };
    return el('label', { className: `tune ${SOUNDS[kind].includes(sound) ? '' : 'extra'}` }, radio, el('span', { className: 'about' }, el('strong', { textContent: sound.name }), el('small', {}, `${sound.about} · `, el('a', { href: sound.page, title: 'Open on Pixabay', textContent: sound.by }))),
      el('button', { type: 'button', ariaLabel: `Play ${sound.name}`, onclick: (e) => { e.preventDefault(); preview(kind, sound.id); } }, icon('play'), 'Play'));
  }));
  /** The user's own sounds, under the ones that come with the app. */
  async function drawOwn() {
    const all = await own.list().catch(() => []);
    for (const [kind, box] of [['urgent', urgent], ['done', done]]) {
      for (const old of box.querySelectorAll('.own')) old.remove();
      box.append(...all.map((name) => {
        const id = `${OWN}${name}`, radio = el('input', { type: 'radio', name: kind, value: id, checked: get(kind) === id });
        radio.onchange = () => { set(kind, id); preview(kind, id); };
        return el('label', { className: 'tune own' }, radio, el('span', { className: 'about' }, el('strong', { textContent: name.replace(/\.\w+$/, ''), title: name }), el('small', { textContent: 'Your own' })),
          el('button', { type: 'button', ariaLabel: `Play ${name}`, onclick: (e) => { e.preventDefault(); preview(kind, id); } }, icon('play'), 'Play'),
          el('button', { type: 'button', className: 'tool-button', title: 'Remove', ariaLabel: `Remove ${name}`, onclick: async (e) => { e.preventDefault(); if (!await own.remove(name)) return; forget(id); for (const k of ['urgent', 'done']) if (get(k) === id) { set(k, SOUNDS[k][0].id); (k === 'urgent' ? urgent : done).querySelector('input').checked = true; } drawOwn(); } }, icon('close')));
      }), el('button', { type: 'button', className: 'own add-sound', onclick: async () => { const added = await own.add(); if (!added) return; set(kind, `${OWN}${added}`); await drawOwn(); preview(kind, `${OWN}${added}`); } }, icon('plus'), 'Use your own sound…'));
    }
  }
  const urgent = group('urgent', 'When an agent needs you · repeats'), done = group('done', 'When a task is finished · once');
  const volume = el('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: get('volume'), ariaLabel: 'Volume' });
  volume.onchange = () => { set('volume', Number(volume.value)); preview('done'); };
  const size = el('div', { className: 'stepper' }), showSize = () => size.replaceChildren(
    el('button', { textContent: '−', ariaLabel: 'Smaller', onclick: () => { setZoom(zoom() - 0.1); showSize(); } }), `${Math.round(zoom() * 100)}%`,
    el('button', { textContent: '+', ariaLabel: 'Larger', onclick: () => { setZoom(zoom() + 0.1); showSize(); } }));
  showSize();

  const look = el('select', { ariaLabel: 'Theme' }, ...[['system', 'Same as Windows'], ['light', 'Light'], ['dark', 'Dark']].map(([value, textContent]) => el('option', { value, textContent, selected: value === theme() })));
  look.onchange = () => setTheme(look.value);
  const limit = el('select', { ariaLabel: 'How many times in a row' }, ...[...new Set([5, 10, 25, 50, 100, pause.limit()])].sort((a, b) => a - b).map((n) => el('option', { value: n, textContent: `After ${n} times`, selected: n === pause.limit() })));
  limit.onchange = () => pause.set('limit', Number(limit.value));
  const whom = el('select', { ariaLabel: 'Which agents are paused' }, ...[['both', 'All agents'], ['devin', 'Only Devin'], ['claude', 'Only Claude'], ['codex', 'Only Codex'], ['muse', 'Only Muse']].map(([value, textContent]) => el('option', { value, textContent, selected: value === pause.who() })));
  whom.onchange = () => pause.set('who', whom.value);
  const details = el('div', { className: 'pause-details', hidden: !pause.on() }, limit, whom);
  const pauseItem = item('Pause after going on by itself', 'Agents are woken when a command ends, a file or page changes, or a time has passed. When this is off, they never stop by themselves. When it is on, they wait for you after a number of times in a row, so that a loop cannot use up your quota.', toggle('Pause after going on by itself', pause.on, (on) => { pause.set('on', on); details.hidden = !on; }));
  pauseItem.firstChild.append(details);
  const looks = el('div', { className: 'looks', role: 'radiogroup', ariaLabel: 'Colors' }, ...LOOKS.map(({ id, name }) => {
    const shot = el('div', { className: 'look-shot', ariaHidden: 'true' }, el('b', {}, el('i'), el('i'), el('i')), el('u', {}, el('i'), el('i'), el('i')));
    shot.dataset.look = id;
    const b = el('button', { type: 'button', className: 'look', role: 'radio', ariaChecked: String(id === colors()) }, shot, el('span', { textContent: name }));
    b.onclick = () => { setLook(id); for (const other of looks.children) other.ariaChecked = String(other === b); };
    return b;
  }));
  const looksItem = item('Colors', 'Every color theme has a light and a dark version.', looks);
  looksItem.classList.add('looks-item');

  const spoken = el('select', { ariaLabel: 'Dictation language' }, ...LANGUAGES.map(([value, name]) => el('option', { value, textContent: name, selected: value === language() })));
  spoken.onchange = () => setLanguage(spoken.value);
  /** Where speech becomes text, with the download that the way without the internet needs. */
  const where = el('select', { ariaLabel: 'Where speech becomes text' }, ...[['', 'Google, online'], ['local', 'This computer']].map(([value, name]) => el('option', { value, textContent: name, selected: (value === 'local') === hearing.local() })));
  const fetchModel = el('button'), hears = item('Where speech becomes text', '', el('span', { className: 'update-buttons' }, fetchModel, where)), hearsText = hears.querySelector('p');
  hears.classList.add('whole');
  let watching = null;
  async function drawHearing() {
    clearTimeout(watching);
    const here = where.value === 'local', now = await hearing.status().catch((e) => ({ error: String(e) }));
    hearsText.className = here && now.error ? 'bad' : '';
    hearsText.textContent = !here ? 'Google Chrome sends your voice to Google, which returns the text. The text appears while you speak.'
      : now.fetching ? `Downloading the speech model… ${now.percent}%`
        : now.error ? `Not downloaded. ${now.error}`
          : now.ready ? 'Your voice stays on this computer, also without the internet. The text appears a few seconds after each pause. While you dictate it uses about 1 GB of memory. Transcripts of calls still use Google.'
            : 'This needs a speech model, which is downloaded once: 260 MB. After that, your voice stays on this computer.';
    fetchModel.hidden = !here || now.fetching;
    fetchModel.textContent = now.ready ? 'Delete the model' : now.error ? 'Try again' : 'Download';
    fetchModel.onclick = async () => { if (now.ready) await hearing.remove(); else hearing.download().catch(() => {}).then(drawHearing); setTimeout(drawHearing, 200); };
    if (now.fetching) watching = setTimeout(() => { if (hears.isConnected) drawHearing(); }, 1000);
  }
  where.onchange = () => { hearing.use(where.value === 'local'); drawHearing(); };
  drawHearing();

  const mapSwitch = toggle('Code map', () => codeMap().on, setCodeMap);
  const mapItem = item('Code map', '', mapSwitch), about = mapItem.querySelector('p');
  watchCodeMap(() => {
    const { on, status, error } = codeMap(), what = 'Agents look things up in an index of your project instead of reading file after file. They decide when it is worth it. Everything stays on this computer.';
    mapSwitch.ariaChecked = String(on);
    about.textContent = !on ? what : { downloading: `${what} Downloading it once (47 MB, 352 MB on disk)…`, failed: `It could not be installed: ${error} Turn it off and on to try again.` }[status] ?? `${what} Applies to sessions you open from now on.`;
  });

  const outsideSwitch = toggle('Show sessions from Claude Desktop', () => outside().on, setOutside);
  const outsideItem = item('Show sessions from Claude Desktop', '', outsideSwitch), outsideAbout = outsideItem.querySelector('p');
  watchOutside(() => {
    const { on, status, error, count } = outside(), what = 'Local Claude Code sessions from Claude Desktop and the terminal appear in the sidebar. Continuing one here makes a copy; the original is never changed.';
    outsideSwitch.ariaChecked = String(on);
    outsideAbout.textContent = !on ? `${what} Needs Node.js, and downloads Anthropic's Agent SDK once (2 MB).` : { loading: `${what} Reading…`, failed: `${error} Turn it off and on to try again.` }[status] ?? `${what} Found ${count}.`;
  });

  const tools = Object.values(agents).map((agent) => {
    const button = el('button', { textContent: 'Check for updates', title: 'Runs its official update in the background', onclick: () => updates.run(agent) });
    const row = item(agent.warning ? 'Connection' : `${agent.name} command line`, 'Reading its version…', button), about = row.querySelector('p');
    updates.watch(agent, async (state) => {
      const working = ['waiting', 'running'].includes(state?.phase);
      row.classList.toggle('updating', working);
      button.disabled = working;
      button.replaceChildren(...(working ? [el('i')] : []), working ? { waiting: 'Waiting…', running: 'Updating…' }[state.phase] : state?.phase === 'failed' ? 'Try again' : 'Check for updates');
      about.role = 'status';
      about.className = { done: 'good', same: 'good', failed: 'bad' }[state?.phase] ?? '';
      if (state) { about.title = about.textContent = state.text; return; }
      const v = await version(agent);
      if (!updates.active(agent) && !about.className) about.textContent = v ? `Version ${v}` : 'Not found on this computer.';
    });
    return row;
  });

  function sync() { urgent.disabled = done.disabled = volume.disabled = !get('sound'); done.hidden = get('same'); for (const x of urgent.querySelectorAll('.extra')) x.hidden = !get('same') && !x.querySelector('input').checked; urgent.querySelector('legend').textContent = get('same') ? 'For both · repeats when an agent needs you, once when a task is finished' : 'When an agent needs you · repeats'; }
  sync();
  drawOwn();

  const link = connect(Object.fromEntries(Object.values(agents).map((agent, i) => [agent.id, tools[i]])));
  const messages = el('select', { ariaLabel: 'WhatsApp messages' }, ...[['direct', 'From people'], ['all', 'From people and groups'], ['off', 'None']].map(([value, textContent]) => el('option', { value, textContent, selected: value === whatsappNotify() })));
  messages.onchange = () => setWhatsappNotify(messages.value);
  const SECTIONS = [
    ['', [
      ['general', 'General', 'gear', [
        item('Suggest the next message', 'Claude guesses what you might ask next and shows it below its answer. Click it to put it in the message box. Applies to sessions you open from now on.', toggle('Suggest the next message', suggestions, setSuggestions)),
        item('Archive sessions when their pull request is done', 'After the pull request made in a session is merged or closed, the session moves to the archive. Its files stay. The session you have open is left alone.', toggle('Archive sessions when their pull request is done', archives, setArchives)),
        outsideItem,
        item('Hide this app when you share your screen', 'Others then see what is behind it, in meetings, recordings and screenshots. You still see it. Its notifications are not shown meanwhile; its button in the taskbar stays visible.', toggle('Hide this app when you share your screen', hidden, setHidden))]],
      ['appearance', 'Appearance', 'palette', [
        item('Theme', 'Follow Windows, or always light or dark.', look), looksItem, backdrop(),
        item('Interface size', 'You can also use Ctrl + and Ctrl −.', size),
        item('Keep showing movement while an agent works', 'Only matters when animations are off in Windows. The light around working sessions and the waiting signs then still move, so you can see that something is happening.', toggle('Keep showing movement while an agent works', moves, setMoves))]],
      ['notifications', 'Notifications', 'sound', [
        option('Alarm sound', 'Rings when an agent needs you, and once when a task is finished.', 'sound'),
        option('Same sound for both', 'One sound for when an agent needs you and when a task is finished.', 'same'),
        urgent, done,
        item('Volume', 'Your Windows volume applies on top of this.', volume),
        option('Keep ringing when it is urgent', `Permission, questions and errors ring until you open All in One Code, for up to 5 minutes.`, 'repeat'),
        option('Windows notifications', 'Shown when All in One Code is not in front. Click one to open its session. They close by themselves, and are gone once you are back.', 'toast'),
        item('WhatsApp messages', 'Which new messages you are told about here. Muted chats are always quiet, and your phone rings as before.', messages)]],
      ['voice', 'Voice', 'mic', [item('Dictation language', 'Speak with the microphone button or Ctrl+M.', spoken), hears,
        item('Dictation source', 'Use a microphone or transcribe computer audio.', devices.control('source')),
        item('WhatsApp microphone', 'Your voice on WhatsApp calls.', devices.control('input')),
        item('WhatsApp speaker', 'Where you hear the other person.', devices.control('output'))]]]],
    ['Agents', [
      ['providers', 'Providers', 'agent', [link.node]],
      ['alone', 'Going on alone', 'reload', [
        pauseItem,
        item('Recover session context', 'Keep searchable excerpts for each session on this computer. After a context reset, include a short checkpoint with the next message. Use /recover to request one. Turning this off clears the local index.', toggle('Recover session context', recovers, setRecovers)),
        item('Continue after a restart', 'When the app closes while an agent works, for example because of an update, a crash or a power cut, the agent goes on as soon as the app is open again. Whoever was waiting for your answer waits for you.', toggle('Continue after a restart', continues, setContinues)),
        item('Continue when the limit is over', 'When Claude or Codex reaches the limit of your plan, it goes on by itself once that limit is reset. You can cancel it in the conversation. The app has to be open. Devin does not say when its quota comes back.', toggle('Continue when the limit is over', waitsOut, setWaitsOut)),
        item('Continue answers that were cut off', 'When an answer hits the output limit, the agent is told to go on from there with shorter reasoning. ', toggle('Continue answers that were cut off', resumes, setResumes))]],
      ['together', 'Working together', 'swap', [
        item('Let Devin and Claude help each other', 'Ask one to question the other or give it a task as a subagent. The helper uses its own quota, and you confirm it once per session. Applies to sessions you open from now on.', toggle('Let Devin and Claude help each other', teamwork, setTeamwork)),
        item('Let Devin and Claude share notes', 'What one of them finds out about a project, such as how to run its tests, is written down for both. You see every note and can undo it; the list is under Shared notes in the Environment panel. Applies to sessions you open from now on.', toggle('Let Devin and Claude share notes', shares, setShares)),
        item('Let sessions know about each other', 'Ask an agent what another session did, or have it pass on a message. Agents can also suggest a task for a new session. Reading another project and sending messages ask you first. Applies to sessions you open from now on.', toggle('Let sessions know about each other', crossed, setCrossed))]],
      ['tools', 'Tools', 'plug', [
        mapItem,
        item('Let agents use the preview', 'Agents can open pages in the Preview panel, see them, click and type. Sites other than localhost ask you first. Applies to sessions you open from now on.', toggle('Let agents use the preview', agentPreview, setAgentPreview)),
        item('Check web changes in the preview', 'In projects with a dev server, agents look at the page after changing it and fix what is wrong before they finish. Uses a little more of your quota. Applies to sessions you open from now on.', toggle('Check web changes in the preview', verifies, setVerifies)),
        item('Let agents use applications on this computer', 'Agents can look at a window and press, type and scroll in it, for example in Excel or a program you are building. Each application asks you first in every session, except in Bypass mode. Terminals, browsers, password managers and Windows settings are never available. Applies to sessions you open from now on.', toggle('Let agents use applications on this computer', operates, setOperates))]]]],
    ['More', [['about', 'About', 'info', [own.update(item)]]]],
  ];
  return { ...frame(SECTIONS, start), drawAccounts: link.draw };
}

/** The list of sections on the left, with a search, and the open section next to it. Closed ones stay in the page, so what they show goes on. */
function frame(groups, start) {
  const all = groups.flatMap(([, list]) => list), body = el('div', { className: 'settings-body' }), nav = el('div', { className: 'settings-list' });
  const pages = new Map(all.map(([id, name, , content]) => [id, el('section', { ariaLabel: name }, el('h2', { textContent: name }), ...content)]));
  body.append(...pages.values());
  let open = pages.has(start) ? start : 'general';
  const find = el('input', { type: 'text', placeholder: 'Search', ariaLabel: 'Search settings', spellcheck: false });
  function show(id, target = null) {
    open = id;
    for (const [key, page] of pages) page.hidden = key !== id;
    list();
    const scroller = body.closest('#scroll');
    if (target) { target.scrollIntoView({ block: 'center' }); target.classList.remove('found'); void target.offsetWidth; target.classList.add('found'); } else if (scroller) scroller.scrollTop = 0;
  }
  const entry = (label, shape, run, detail = '', current = false) => el('button', { type: 'button', ariaCurrent: String(current), onclick: run }, icon(shape), el('span', {}, label, ...(detail ? [el('small', { textContent: detail })] : [])));
  function list() {
    const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return nav.replaceChildren(...groups.map(([title, entries]) => el('div', { role: 'group', ariaLabel: title || 'Preferences' }, ...(title ? [el('small', { className: 'group-name', textContent: title })] : []), ...entries.map(([id, name, shape]) => entry(name, shape, () => show(id), '', id === open)))));
    const hits = all.flatMap(([id, name, shape]) => {
      const inside = [...pages.get(id).querySelectorAll('.item')].map((node) => ({ node, title: node.querySelector('strong, .private')?.textContent ?? '', text: node.textContent.toLowerCase() })).filter((x) => words.every((w) => x.text.includes(w)) && !x.node.classList.contains('account'));
      return [...(words.every((w) => name.toLowerCase().includes(w)) ? [entry(name, shape, () => show(id))] : []), ...inside.map((x) => entry(x.title, shape, () => show(id, x.node), name))];
    });
    nav.replaceChildren(...(hits.length ? hits : [el('p', { className: 'none', textContent: 'No settings found' })]));
  }
  find.oninput = list;
  find.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (find.value.trim()) nav.querySelector('button')?.click(); }
    if (e.key === 'Escape' && find.value) { e.preventDefault(); e.stopPropagation(); find.value = ''; list(); }
  };
  show(open);
  return { node: el('div', { className: 'page settings' }, el('div', { className: 'settings-nav', role: 'navigation', ariaLabel: 'Settings' }, el('label', { className: 'settings-search' }, icon('search'), find), nav), body), section: () => open };
}
