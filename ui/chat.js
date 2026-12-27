// Draws the conversation of one session. All functions take the session `s`, with `s.log` as its container.
import { chart, chartOf, drawing, drawingOf } from './chart.js';
import { el, markdown, markdownInto, diffView } from './render.js';
import { addressOf, picturesOf, thumbnails, view } from './viewer.js';
import { timed } from './turns.js';
import { icon } from './icons.js';
import { langOf, tokens, paint, MAX } from './highlight.js';
import { menu, clipboard } from './ui.js';
import { agents, agentOf } from './agents.js';
import { outward } from './place.js';
import { describe, isAuto, isBackground } from './tasks.js';
import { questionCard } from './questions.js';
import { unrelay } from './crossing.js';
import { category, summarize, counts, step, activity, elapsed } from './summary.js';

const DONE = new Set(['completed', 'failed', 'stopped']);

const plain = (text) => text.replace(/\s+/g, ' ').trim();

/** `scroller(s)`: the scrolling element where this session is visible, or `null`. `expanded()`: steps start unfolded. */
export function chat({ pick, openSession = () => {}, scroller, expanded = () => false, watched, answered, fork, revert, restore, readImage = async () => { throw 'none'; }, files = null }) {
  const thumbs = thumbnails(readImage);
  function reset(s) {
    s.log ??= el('div', { className: 'log' });
    Object.assign(s, { block: null, group: null, plan: null, status: null, tools: new Map(), asks: new Map(), visuals: new Set(), marker: null, said: new WeakMap() });
    s.log.replaceChildren();
  }

  /** Changes content without moving the screen while the user reads further up. */
  function edit(s, change) {
    const scroll = scroller(s), follow = scroll && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    change();
    if (follow) scroll.scrollTop = scroll.scrollHeight;
  }

  const split = (s) => { s.block = null; s.group = null; };
  const add = (s, node) => edit(s, () => {
    // The "New" line above the first thing that appears while the user is not looking at this session.
    if (!s.marker && !s.loading && !s.helperOf && !watched(s) && node.matches('.agent, .group, .ask')) {
      s.marker = el('div', { className: 'new', role: 'separator' }, el('span', { textContent: 'New' }));
      s.log.append(s.marker);
    }
    s.log.append(node);
    if (!s.loading && scroller(s)) node.classList.add('enter');
  });
  /** Inserts something that only became ready after other things may have followed below it. */
  const after = (s, anchor, ...nodes) => edit(s, () => (anchor?.isConnected || anchor?.parentNode === s.log ? anchor.after(...nodes) : s.log.append(...nodes)));
  /** Claude's guess at the next message; disappears with any new message. */
  function suggest(s, text, use) {
    s.log.querySelector('.suggest')?.remove();
    add(s, el('div', { className: 'suggest' }, el('small', { textContent: 'Suggested reply' }),
      el('button', { type: 'button', className: 'suggest-text', title: 'Put this in the message box to change it first', onclick: () => use(text, false) }, icon('pencil'), el('span', { textContent: text })),
      el('button', { type: 'button', className: 'suggest-send', title: 'Send this as it is', onclick: () => use(text, true) }, 'Send', icon('send'))));
  }
  const note = (s, text, kind = '') => { split(s); add(s, el('div', { className: `note ${kind}`, textContent: text })); };

  /** Inline pictures have no path. Save the same bytes that are on screen. */
  function figure({ path, caption, image, open, data = image?.data }) {
    const extension = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[image?.mimeType] ?? 'png';
    const name = path?.split(/[\\/]/).pop() || 'picture.' + extension, src = image && addressOf(image);
    const act = (shape, title, run) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick: run }, icon(shape));
    const save = () => files.save(path || name, data ?? null);
    const body = image
      ? el('button', { type: 'button', className: 'shown-picture', title: 'Open large', onclick: () => view([{ address: () => src, name }]) }, el('img', { src, alt: caption || name }))
      : el('button', { type: 'button', className: 'shown-card', title: path, onclick: open ?? save }, icon('file'), el('strong', { textContent: name }));
    const foot = el('div', { className: 'shown-foot' }, el('figcaption', { textContent: caption || (image ? name : open ? 'Click to open' : 'Click to save') }));
    if (files) {
      foot.append(act('save', 'Save as\u2026', save));
      if (path && open) foot.append(act('folder', 'Show in its folder', () => files.reveal(path)));
    }
    return el('figure', { className: 'shown-file' }, body, foot);
  }
  function file(s, about) { split(s); add(s, figure(about)); }

  /** Resolve a local attachment relative to its own session, even if another project is in front. */
  function made(s, { uri, name }) {
    if (/^https?:\/\//i.test(uri)) return stream(s, 'agent', { type: 'text', text: '\n\n' + uri + '\n\n' });
    if (/^file:/i.test(uri)) {
      try {
        const url = new URL(uri);
        if (url.host) return note(s, 'This file is on another computer.');
        uri = decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, '$1');
      } catch { return note(s, 'This file link could not be read.'); }
    }
    if (/^[a-z][\w+.-]+:/i.test(uri) || /^[\\/]{2}[^?]/.test(uri)) return note(s, 'This attachment is unavailable here: ' + (name || uri));
    const local = outward(s.cwd, uri), path = /^([a-z]:|[\\/])/i.test(local) ? local : s.cwd + '\\' + local;
    const about = { path, caption: name, open: () => files?.open(s, path) }, node = figure(about);
    split(s);
    add(s, node);
    if (/\.(png|jpe?g|gif|webp)$/i.test(path)) readImage(path).then((image) => edit(s, () => node.replaceWith(figure({ ...about, image }))), () => {});
  }
  /** A chart or drawing. It comes from the tool and again from the step in the history, so each is only drawn once. */
  function visual(s, name, args) {
    const made = (name === 'show_chart' ? chartOf : drawingOf)(args), key = JSON.stringify(made);
    if (typeof made === 'string' || s.visuals.has(key)) return;
    s.visuals.add(key);
    split(s);
    add(s, (name === 'show_chart' ? chart : drawing)(made));
  }
  const offer = (s, text, label, run) => { split(s); add(s, el('div', { className: 'offer' }, el('span', { textContent: text }), el('button', { type: 'button', className: /^(Undo|Cancel|Stop)$/.test(label) ? 'calm' : '', textContent: label, onclick: run }))); };

  /** A task suggested by the agent. Each button: [label, action, primary?]. The card becomes one line once decided. */
  function suggestion(s, { title, why }, buttons) {
    split(s);
    const card = el('div', { className: 'ask idea', role: 'group' }, el('small', { textContent: 'Suggested task' }), el('strong', { textContent: title }), ...(why ? [el('p', { textContent: why })] : []));
    const over = (text) => edit(s, () => card.replaceWith(el('div', { className: 'note', textContent: `${text}: ${title}` })));
    card.append(el('div', { className: 'buttons' }, ...buttons.map(([label, run, main]) => el('button', { type: 'button', textContent: label, className: main ? 'primary' : '', onclick: () => run(over) }))));
    add(s, card);
  }

  /** Asks for environment variables. The button opens the form; afterwards the card says what became of it. */
  function secrets(s, { title, detail, file, sign: kind, add: fill, skip }) {
    split(s);
    const sign = el('span', { className: 'env-sign' }, icon(kind)), what = el('small', { textContent: detail }), buttons = el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Not now', onclick: skip }), el('button', { type: 'button', className: 'primary', textContent: kind === 'lock' ? 'Add' : 'Fill in', title: kind === 'lock' ? `Fill in and save in ${file}` : 'Open the form', onclick: fill }));
    const card = el('div', { className: 'ask idea env-card', role: 'group', ariaLabel: title }, sign, el('div', {}, el('strong', { textContent: title }), what), buttons);
    const over = (text, good) => edit(s, () => { card.classList.add(good ? 'saved' : 'skipped'); sign.replaceChildren(icon(good ? 'check' : kind)); what.textContent = text; buttons.remove(); });
    add(s, card);
    return { done: (text) => over(text, true), gone: (text) => over(text, false) };
  }

  /** A message from another session: the title it came from on top, and the content without the sentence meant for the agent. */
  function relayed(body, text) {
    const from = unrelay(text), bubble = body.parentNode;
    if (from && !bubble.querySelector('.from')) bubble.prepend(el('button', { type: 'button', className: 'from', title: 'Open that session', onclick: () => openSession(from.id) }, icon('chat'), `From “${from.title}”`));
    return from?.text ?? text;
  }

  /** The border between two agents in the same session. */
  function switched(s, { from, to, point }) {
    split(s);
    s.plan = null;
    add(s, el('div', { className: 'switched', role: 'separator' }, el('span', { textContent: `${agents[from].name} → ${agents[to].name}` }),
      ...(point ? [el('button', { type: 'button', textContent: 'Restore files', title: `Put the project files back to how they were when ${agents[to].name} took over`, onclick: () => restore(s, point) })] : [])));
  }

  // ---- Messages ----

  const picture = (image) => el('img', { src: addressOf(image), alt: 'Attached image', className: 'enlarge', title: 'Show larger', onclick: () => view([{ address: () => addressOf(image), name: '' }]) });

  /** Puts the fork and revert buttons on messages the agent knows as steps. */
  function mark(s) {
    const steps = new Map((s.steps ?? []).map((x) => [x.stepId, x])), bubbles = [...s.log.querySelectorAll('.user')], taken = new Set(bubbles.map((b) => b.dataset.step));
    // A new message has no ID yet, so it is matched by the summary of its step.
    for (const x of steps.values()) if (!taken.has(x.stepId)) {
      const start = plain(x.summary ?? '').replace(/(\.\.\.|…)$/, ''), bubble = bubbles.findLast((b) => !b.dataset.step && start && plain(s.said.get(b) ?? '').startsWith(start));
      if (bubble) bubble.dataset.step = x.stepId;
    }
    for (const b of bubbles) {
      const actions = b.parentNode.querySelector('.step-actions');
      actions.hidden = !steps.has(b.dataset.step);
      // The branch would only hold the part of one agent.
      actions.firstChild.hidden = Boolean(s.link);
    }
  }

  /** Options to choose from. The answer is an ordinary message, after which they only show what was picked. */
  function choices(s, options) {
    split(s);
    const row = el('div', { className: 'choices', role: 'group', ariaLabel: 'Choose an answer' }, ...options.map((text) => el('button', { type: 'button', textContent: text, onclick: () => pick(s, text) })));
    s.group = null;
    add(s, row);
  }
  function picked(s, text) {
    const row = [...s.log.querySelectorAll(':scope > .choices')].at(-1);
    if (!row || row.querySelector('[aria-pressed]')) return;
    row.classList.add('over');
    for (const b of row.children) { b.disabled = true; if (b.textContent.trim() === text.trim()) b.ariaPressed = 'true'; }
  }

  function user(s, { text = '', images = [], files = [], id = null, at = null }) {
    split(s);
    picked(s, text);
    // A follow-up message is still part of the same turn.
    if (!s.status) s.plan = null;
    s.marker?.remove();
    s.marker = null;
    s.log.querySelector('.suggest')?.remove();
    const body = el('div', { className: 'text' }), bubble = el('div', { className: 'user' }, body);
    const more = el('button', { className: 'link', textContent: 'Show more', hidden: true });
    more.onclick = () => { more.textContent = bubble.classList.toggle('full') ? 'Show less' : 'Show more'; };
    bubble.append(more, ...files.map((f) => el('span', { className: 'file', textContent: f })), ...images.map(picture));
    // The button only appears when the message really is cut off.
    new ResizeObserver(() => { if (!bubble.classList.contains('full')) more.hidden = body.clientHeight < 190 || body.scrollHeight <= body.clientHeight + 1; bubble.classList.toggle('cut', !more.hidden); }).observe(body);
    const act = (name, title, run) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick: run }, icon(name));
    const copy = act('copy', 'Copy', () => clipboard().writeText(s.said.get(bubble) ?? ''));
    const steps = el('span', { className: 'step-actions', hidden: true }, act('fork', 'Fork: continue from here in a new session', () => fork(s, bubble.dataset.step)), act('revert', 'Revert: undo this message and everything after it', () => revert(s, bubble.dataset.step, s.said.get(bubble) ?? '')));
    s.said.set(bubble, text);
    if (id) bubble.dataset.step = id;
    add(s, el('div', { className: 'message' }, bubble, el('div', { className: 'actions' }, timed(el('time'), at), copy, steps)));
    mark(s);
    s.block = { kind: 'user', id, text, body, queued: false };
    body.replaceChildren(...markdown(relayed(body, text)));
    return bubble;
  }

  /** `id` tells two consecutive user messages apart while history loads. */
  function stream(s, kind, content, id = null, at = null) {
    if (kind === 'user' && content?.text && isAuto(content.text)) return note(s, describe(content.text));
    if (kind === 'user' && (s.block?.kind !== 'user' || s.block.id !== id)) user(s, { id, at });
    if (kind === 'user' && content?.type !== 'text') {
      if (content?.type === 'image' && content.data) edit(s, () => s.block.body.parentNode.append(picture(content)));
      return;
    }
    if (kind === 'agent') {
      if (content?.type === 'resource_link' && content.uri) return made(s, content);
      if (content?.type === 'image' && content.data) return file(s, { image: content, caption: content.name });
      if (content?.type === 'resource' && content.resource) {
        const { blob, mimeType, uri, text } = content.resource;
        if (typeof blob === 'string' && /^image\/(png|jpeg|webp|gif)$/i.test(mimeType)) return file(s, { image: { data: blob, mimeType } });
        const path = uri?.split(/[\\/]/).pop()?.replace(/[^\w. -]/g, '_') || 'attachment';
        if (typeof blob === 'string') return file(s, { path, data: blob });
        if (typeof text === 'string') {
          const bytes = new TextEncoder().encode(text);
          let binary = '';
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          return file(s, { path, data: btoa(binary) });
        }
      }
    }
    const text = content?.type === 'text' ? content.text : `[${content?.type ?? 'content'}]`;
    if (s.block?.kind !== kind) {
      // A blank line between steps does not split their summary.
      if (kind === 'agent' && !text.trim()) return;
      const body = el('div', { className: kind === 'agent' ? 'agent' : 'thought' });
      if (kind === 'agent') s.lastText = '';
      if (kind === 'agent') { s.group = null; add(s, body); }
      else { const g = group(s); edit(s, () => { g.body.append(body); head(g); }); }
      s.block = { kind, text: '', body, queued: false };
      if (kind === 'agent') body.raw = s.block;
    }
    const block = s.block;
    block.text += text;
    if (kind === 'user') { s.said.set(block.body.parentNode, block.text); picked(s, block.text); }
    if (kind === 'agent' && at) block.body.dataset.at = at;
    if (kind === 'agent') s.lastText = block.text;
    doing(s, kind === 'agent' ? 'Responding' : 'Thinking');
    if (block.queued) return;
    block.queued = true;
    // Drawn at most once every 50 ms, however fast the pieces arrive.
    setTimeout(() => {
      const from = performance.now();
      block.queued = false;
      edit(s, () => (kind === 'thought' ? (block.body.textContent = block.text) : markdownInto(block.body, kind === 'user' ? relayed(block.body, block.text) : block.text)));
      // When drawing gets heavy, the pause grows, so that animation and typing stay smooth.
      block.pause = Math.min(400, Math.max(50, (performance.now() - from) * 8));
    }, block.pause ?? 50);
  }

  // ---- Tool steps ----

  function group(s) {
    if (s.group) return s.group;
    const g = { tools: [], label: el('span'), numbers: el('span', { className: 'numbers' }), pictures: el('span', { className: 'thumbs' }), body: el('div', { className: 'steps' }) };
    s.group = g;
    add(s, el('details', { className: 'group', open: expanded() }, el('summary', {}, g.label, g.numbers, icon('right'), g.pictures), g.body));
    return g;
  }

  function head(g) {
    // What is not finished must not be described as done.
    const all = g.tools.map((t) => t.data), data = g.tools.filter((t) => t.background || DONE.has(t.data.status)).map((t) => t.data), n = counts(data), failed = data.filter((d) => d.status === 'failed').length;
    g.label.textContent = data.length ? summarize(data) : all.length ? activity(all.at(-1)) : 'Thought process';
    g.numbers.replaceChildren(
      ...(n.added ? [el('span', { className: 'plus', textContent: `+${n.added}` })] : []),
      ...(n.removed ? [el('span', { className: 'minus', textContent: `-${n.removed}` })] : []),
      ...(failed ? [el('span', { className: 'minus', textContent: failed === data.length ? 'Failed' : `${failed} failed` })] : []));
  }

  /** The first pictures of all steps, on the row that stands for them. */
  function collect(g) {
    const all = g.tools.flatMap((t) => [...t.pictures.querySelectorAll('.thumb')]).filter((b) => !b.hidden), most = 3;
    g.pictures.replaceChildren(...all.slice(0, most).map((b, i) => { const small = b.cloneNode(true); small.onclick = (e) => { e.preventDefault(); e.stopPropagation(); view(all.map((x) => x.picture), i); }; return small; }), ...(all.length > most ? [el('small', { textContent: `+${all.length - most}` })] : []));
  }

  function tool(s, update) {
    let t = s.tools.get(update.toolCallId);
    if (!t) {
      const g = group(s);
      t = { data: {}, group: g, node: el('details'), summary: el('summary'), pictures: el('span', { className: 'thumbs' }), body: el('div', { className: 'body' }) };
      t.node.append(t.summary, t.body);
      g.tools.push(t);
      s.tools.set(update.toolCallId, t);
      s.block = null;
      edit(s, () => g.body.append(t.node));
    }
    for (const key of ['title', 'kind', 'status', 'content', 'locations', 'rawInput']) if (update[key] != null) t.data[key] = update[key];
    t.background ||= isBackground(update);
    const shows = t.data.status === 'completed' && /\bshow_(?:chart|drawing)\b/.exec(t.data.title ?? '')?.[0], drawn = t.data.rawInput?.html || t.data.rawInput?.series ? t.data.rawInput : t.data.rawInput?.arguments;
    if (shows && drawn) queueMicrotask(() => visual(s, shows, drawn));
    // Live show_file calls draw their own card. Rebuild it from the recorded step on replay.
    if (s.loading && !t.restored && t.data.status === 'completed' && /\bshow_file from app\b/.test(t.data.title ?? '')) {
      const args = t.data.rawInput?.arguments ?? t.data.rawInput;
      if (typeof args?.path === 'string' && args.path) {
        t.restored = true;
        made(s, { uri: args.path, name: args.caption });
      }
    }
    const { text, detail } = step(t.data);
    edit(s, () => {
      t.node.className = `tool ${t.data.status ?? 'pending'}`;
      const n = counts([t.data]), command = category(t.data) === 'ran';
      t.summary.replaceChildren(el('span', { className: 'what' }, text, ...(detail ? [' ', el(command ? 'code' : 'b', { textContent: detail })] : [])),
        ...(n.added ? [el('span', { className: 'plus', textContent: `+${n.added}` })] : []), ...(n.removed ? [el('span', { className: 'minus', textContent: `-${n.removed}` })] : []),
        ...(t.data.status === 'failed' ? [el('span', { className: 'minus', textContent: 'Failed' })] : []), icon('right'), t.pictures);
      thumbs(t.pictures, picturesOf(t.data), () => collect(t.group), t.group.label);
      if (update.content) t.output = update.content.flatMap(content);
      const line = command && t.data.rawInput?.command;
      if (update.content || line !== t.line) { t.line = line; t.body.replaceChildren(...(line ? [shell(line)] : []), ...(t.output ?? [])); }
      head(t.group);
    });
    // Background commands send output every second, although the agent is already doing something else.
    if (!DONE.has(t.data.status) && !t.background) doing(s, activity(t.data));
  }

  /** The whole command, because its title only has room for one line. */
  const shell = (line) => el('div', { className: 'code shell-line' }, el('button', { className: 'copy', textContent: 'Copy' }), el('pre', {}, el('code', {}, ...(line.length < MAX ? paint(tokens(line, 'sh')) : [line]))));

  function content(c) {
    if (c.type === 'diff') return [diffView(c.oldText, c.newText, null, langOf(c.path))];
    // The preview of the command is already in the title.
    if (c.type !== 'content' || c._meta?.['cognition.ai/preview_is_shell_command'] || c.content?._meta?.['cognition.ai/preview_is_shell_command']) return [];
    const text = c.content.text ?? c.content.resource?.text;
    return text ? [el('pre', { textContent: text })] : [];
  }

  function plan(s, entries, intro = '') {
    s.todo = { entries, intro: intro || '' };
    // The card stays in place for one turn, so the steps below it stay summed up in one line.
    if (!s.plan) { s.plan = el('ul', { className: 'plan', ariaLabel: 'Tasks' }); split(s); add(s, s.plan); }
    edit(s, () => {
      s.plan.replaceChildren(...(intro ? [el('li', { className: 'intro', textContent: intro })] : []), ...entries.map((e) => el('li', { className: e.status }, el('i', {}, ...(e.status === 'completed' ? [icon('check')] : [])), el('span', { textContent: e.content }))));
    });
  }

  // ---- Permissions ----

  const label = (o) => ({ allow_once: 'Allow once', reject_once: 'Deny' })[o.optionId] ?? o.name;

  /** `from`: the session asking for permission, when that is a helper of the other agent. */
  function ask(s, id, { toolCall = {}, options }, reply, runEdited, from = s) {
    if (toolCall.title && !toolCall._meta?.plan) tool(from, toolCall);
    const who = from === s ? agentOf(s).name : `${agentOf(from).name} (helping ${agentOf(s).name})`;
    const known = (from.tools.get(toolCall.toolCallId) ?? [...(from.agents?.values() ?? [])].map((a) => a.view?.tools.get(toolCall.toolCallId)).find(Boolean))?.data ?? {};
    const command = toolCall._meta?.['cognition.ai/editableCommand'] ?? known.rawInput?.command;
    const card = el('div', { className: 'ask', role: 'group' });
    const edits = [];
    const answer = (option, silent = false, changed = null) => {
      if (!s.asks.delete(id)) return;
      reply(option?.optionId ?? null, changed);
      if (changed) tool(from, { toolCallId: toolCall.toolCallId, rawInput: { command: changed } });
      edit(s, () => card.remove());
      if (!silent && (!option || option.kind.startsWith('reject'))) note(s, `${option ? 'Denied' : 'Canceled'}: ${command ?? known.title ?? 'action'}`);
      answered(s);
    };
    const main = options.filter((o) => o.kind.endsWith('_once')), more = options.filter((o) => !o.kind.endsWith('_once'));
    card.append(el('strong', { textContent: command ? `Allow ${who} to run this command?` : `Allow ${who} to ${toolCall._meta?.plan ? toolCall.title : `use ${known.title ?? toolCall.title ?? 'this tool'}`}?` }));
    if (toolCall._meta?.plan) card.append(el('div', { className: 'agent proposal' }, ...markdown(toolCall._meta.plan)));
    const deny = options.find((o) => o.kind === 'reject_once');
    if (command) {
      const shown = el('pre', { textContent: command });
      card.append(shown);
      if (runEdited && deny) {
        const field = el('textarea', { value: command, ariaLabel: 'Command', spellcheck: false, rows: Math.min(8, command.split('\n').length + 1) });
        const save = el('button', { type: 'button', className: 'primary', textContent: 'Run edited command', onclick: () => { const text = field.value.trim(); if (!text) return; if (text === command.trim()) return answer(main.find((o) => o.kind === 'allow_once')); const once = main.find((o) => o.kind === 'allow_once'); if (agentOf(from).editsCommands) return answer(once, true, text); answer(deny, true); runEdited(text); } });
        const editor = el('div', { className: 'editor' }, field, el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => { editor.replaceWith(shown); choices.hidden = false; } }), save));
        edits.push(el('button', { type: 'button', textContent: 'Edit', title: 'Change the command before it runs', onclick: () => { shown.replaceWith(editor); choices.hidden = true; field.focus(); } }, icon('pencil')));
      }
    }
    const choices = el('div', { className: 'buttons' }, ...edits, ...main.toReversed().map((o) => el('button', { textContent: label(o), className: o.kind === 'allow_once' ? 'primary' : '', onclick: () => answer(o) })));
    if (more.length) {
      const other = el('button', { textContent: 'More options' }, icon('down'));
      other.onclick = () => menu(other, more.map((o) => ({ label: label(o), danger: o.optionId === 'switch_bypass', run: () => answer(o) })));
      choices.prepend(other);
    }
    card.append(choices);
    s.asks.set(id, answer);
    add(s, card);
    doing(s, 'Waiting for permission');
  }

  /** A question with choices. `reply` receives the ACP answer. */
  function question(s, id, { message = '', requestedSchema }, reply) {
    const finish = (answer, text) => {
      if (!s.asks.delete(id)) return;
      reply(answer);
      edit(s, () => card.remove());
      note(s, text);
      answered(s);
    };
    const card = questionCard({ message, schema: requestedSchema, submit: (content, text) => finish({ action: 'accept', content }, `You answered: ${text}`), skip: () => finish({ action: 'decline' }, 'Question skipped') });
    const cancel = () => finish({ action: 'cancel' }, 'Question canceled');
    // Typing is also an answer: the message follows right after this.
    cancel.typed = () => finish({ action: 'decline' }, 'Answered in your message');
    s.asks.set(id, cancel);
    add(s, card);
    doing(s, 'Waiting for your answer');
  }

  // ---- The status line ----

  function doing(s, text) { if (s.status) s.status.text.textContent = text; }

  function begin(s) {
    if (s.status) return;
    const start = Date.now(), text = el('span', { textContent: 'Working' }), time = el('span');
    const node = el('div', { className: 'status' }, el('span', { className: 'spark' }, el('i'), el('i'), el('i')), text, time);
    s.status = { node, text, timer: setInterval(() => { time.textContent = elapsed(Date.now() - start); }, 1000) };
    add(s, node);
  }

  function finish(s) {
    if (s.status) { clearInterval(s.status.timer); s.status.node.remove(); s.status = null; }
    for (const [id, t] of s.tools) if (!DONE.has(t.data.status) && !t.background) tool(s, { toolCallId: id, status: 'stopped' });
    s.block = null;
  }

  return {
    choices, reset, add, after, suggest, suggestion, secrets, note, offer, file, visual, switched, user, mark, stream, tool, plan, ask, question, doing, begin, finish };
}
