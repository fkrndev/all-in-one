// Menggambar percakapan satu sesi. Semua fungsi menerima sesi `s` dengan `s.log` sebagai wadahnya.
import { el, markdown, markdownInto, diffView } from './render.js';
import { icon } from './icons.js';
import { langOf } from './highlight.js';
import { menu, clipboard } from './ui.js';
import { agents, agentOf } from './agents.js';
import { describe, isAuto, isBackground } from './tasks.js';
import { questionCard } from './questions.js';
import { unrelay } from './crossing.js';
import { category, summarize, counts, step, activity, elapsed } from './summary.js';

const DONE = new Set(['completed', 'failed', 'stopped']);

const plain = (text) => text.replace(/\s+/g, ' ').trim();

/** `scroller(s)`: wadah gulir tempat sesi ini sedang terlihat, atau `null`. `expanded()`: langkah-langkahnya langsung terbuka. */
export function chat({ openSession = () => {}, scroller, expanded = () => false, watched, answered, fork, revert, restore }) {
  function reset(s) {
    s.log ??= el('div', { className: 'log' });
    Object.assign(s, { block: null, group: null, plan: null, status: null, tools: new Map(), asks: new Map(), marker: null, said: new WeakMap() });
    s.log.replaceChildren();
  }

  /** Mengubah isi tanpa menggeser layar kalau pengguna sedang membaca ke atas. */
  function edit(s, change) {
    const scroll = scroller(s), follow = scroll && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    change();
    if (follow) scroll.scrollTop = scroll.scrollHeight;
  }

  const split = (s) => { s.block = null; s.group = null; };
  const add = (s, node) => edit(s, () => {
    // Garis "New" di atas hal pertama yang muncul selagi pengguna tidak melihat sesi ini.
    if (!s.marker && !s.loading && !s.helperOf && !watched(s) && node.matches('.agent, .group, .ask')) {
      s.marker = el('div', { className: 'new', role: 'separator' }, el('span', { textContent: 'New' }));
      s.log.append(s.marker);
    }
    s.log.append(node);
    if (!s.loading && scroller(s)) node.classList.add('enter');
  });
  /** Menyisipkan sesuatu yang baru siap setelah hal lain mungkin sudah menyusul di bawahnya. */
  const after = (s, anchor, ...nodes) => edit(s, () => (anchor?.isConnected || anchor?.parentNode === s.log ? anchor.after(...nodes) : s.log.append(...nodes)));
  /** Tebakan Claude tentang pesan berikutnya; hilang begitu ada pesan baru. */
  function suggest(s, text, use) {
    s.log.querySelector('.suggest')?.remove();
    add(s, el('button', { type: 'button', className: 'suggest', title: 'Put this in the message box', onclick: () => use(text) }, el('span', { textContent: text }), icon('right')));
  }
  const note = (s, text, kind = '') => { split(s); add(s, el('div', { className: `note ${kind}`, textContent: text })); };

  /** Keterangan dengan satu tombol, misalnya untuk login. */
  const offer = (s, text, label, run) => { split(s); add(s, el('div', { className: 'offer' }, el('span', { textContent: text }), el('button', { type: 'button', textContent: label, onclick: run }))); };

  /** Usulan tugas dari agent. Setiap tombol: [label, aksi, utama?]. Kartunya diganti satu baris begitu diputuskan. */
  function suggestion(s, { title, why }, buttons) {
    split(s);
    const card = el('div', { className: 'ask idea', role: 'group' }, el('small', { textContent: 'Suggested task' }), el('strong', { textContent: title }), ...(why ? [el('p', { textContent: why })] : []));
    const over = (text) => edit(s, () => card.replaceWith(el('div', { className: 'note', textContent: `${text}: ${title}` })));
    card.append(el('div', { className: 'buttons' }, ...buttons.map(([label, run, main]) => el('button', { type: 'button', textContent: label, className: main ? 'primary' : '', onclick: () => run(over) }))));
    add(s, card);
  }

  /** Pesan dari sesi lain: judul asalnya di atas, isinya tanpa kalimat untuk agent. */
  function relayed(body, text) {
    const from = unrelay(text), bubble = body.parentNode;
    if (from && !bubble.querySelector('.from')) bubble.prepend(el('button', { type: 'button', className: 'from', title: 'Open that session', onclick: () => openSession(from.id) }, icon('chat'), `From “${from.title}”`));
    return from?.text ?? text;
  }

  /** Batas antara dua agent di sesi yang sama. */
  function switched(s, { from, to, point }) {
    split(s);
    s.plan = null;
    add(s, el('div', { className: 'switched', role: 'separator' }, el('span', { textContent: `${agents[from].name} → ${agents[to].name}` }),
      ...(point ? [el('button', { type: 'button', textContent: 'Restore files', title: `Put the project files back to how they were when ${agents[to].name} took over`, onclick: () => restore(s, point) })] : [])));
  }

  // ---- Pesan ----

  const picture = (image) => el('img', { src: `data:${image.mimeType};base64,${image.data}`, alt: 'Attached image' });

  /** Memasang tombol fork dan revert pada pesan yang dikenal Devin sebagai langkah. */
  function mark(s) {
    const steps = new Map((s.steps ?? []).map((x) => [x.stepId, x])), bubbles = [...s.log.querySelectorAll('.user')], taken = new Set(bubbles.map((b) => b.dataset.step));
    // Pesan baru belum punya ID, jadi dicocokkan dengan ringkasan langkahnya.
    for (const x of steps.values()) if (!taken.has(x.stepId)) {
      const start = plain(x.summary ?? '').replace(/(\.\.\.|…)$/, ''), bubble = bubbles.findLast((b) => !b.dataset.step && start && plain(s.said.get(b) ?? '').startsWith(start));
      if (bubble) bubble.dataset.step = x.stepId;
    }
    for (const b of bubbles) {
      const actions = b.parentNode.querySelector('.step-actions');
      actions.hidden = !steps.has(b.dataset.step);
      // Cabangnya hanya akan berisi bagian milik satu agent.
      actions.firstChild.hidden = Boolean(s.link);
    }
  }

  function user(s, { text = '', images = [], files = [], id = null }) {
    split(s);
    // Pesan susulan masih bagian dari giliran yang sama.
    if (!s.status) s.plan = null;
    s.marker?.remove();
    s.marker = null;
    s.log.querySelector('.suggest')?.remove();
    const body = el('div', { className: 'text' }), bubble = el('div', { className: 'user' }, body);
    const more = el('button', { className: 'link', textContent: 'Show more', hidden: true });
    more.onclick = () => { more.textContent = bubble.classList.toggle('full') ? 'Show less' : 'Show more'; };
    bubble.append(more, ...files.map((f) => el('span', { className: 'file', textContent: f })), ...images.map(picture));
    // Tombol hanya muncul kalau pesannya memang terpotong.
    new ResizeObserver(() => { if (!bubble.classList.contains('full')) more.hidden = body.scrollHeight <= body.clientHeight + 1; bubble.classList.toggle('cut', !more.hidden); }).observe(body);
    const act = (name, title, run) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick: run }, icon(name));
    const copy = act('copy', 'Copy', () => clipboard().writeText(s.said.get(bubble) ?? ''));
    const steps = el('span', { className: 'step-actions', hidden: true }, act('fork', 'Fork: continue from here in a new session', () => fork(s, bubble.dataset.step)), act('revert', 'Revert: undo this message and everything after it', () => revert(s, bubble.dataset.step, s.said.get(bubble) ?? '')));
    s.said.set(bubble, text);
    if (id) bubble.dataset.step = id;
    add(s, el('div', { className: 'message' }, bubble, el('div', { className: 'actions' }, copy, steps)));
    mark(s);
    s.block = { kind: 'user', id, text, body, queued: false };
    body.replaceChildren(...markdown(relayed(body, text)));
    return bubble;
  }

  /** `id` membedakan dua pesan pengguna yang berurutan saat riwayat dimuat. */
  function stream(s, kind, content, id = null) {
    if (kind === 'user' && content?.text && isAuto(content.text)) return note(s, describe(content.text));
    if (kind === 'user' && (s.block?.kind !== 'user' || s.block.id !== id)) user(s, { id });
    if (kind === 'user' && content?.type !== 'text') {
      if (content?.type === 'image' && content.data) edit(s, () => s.block.body.parentNode.append(picture(content)));
      return;
    }
    const text = content?.type === 'text' ? content.text : `[${content?.type ?? 'content'}]`;
    if (s.block?.kind !== kind) {
      // Baris kosong di antara langkah tidak memecah ringkasan langkah.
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
    if (kind === 'user') s.said.set(block.body.parentNode, block.text);
    if (kind === 'agent') s.lastText = block.text;
    doing(s, kind === 'agent' ? 'Responding' : 'Thinking');
    if (block.queued) return;
    block.queued = true;
    // Paling sering satu kali gambar per 50 ms, berapa pun cepatnya potongan datang.
    setTimeout(() => {
      const from = performance.now();
      block.queued = false;
      edit(s, () => (kind === 'thought' ? (block.body.textContent = block.text) : markdownInto(block.body, kind === 'user' ? relayed(block.body, block.text) : block.text)));
      // Kalau menggambarnya mulai berat, jedanya diperpanjang supaya animasi dan ketikan tetap lancar.
      block.pause = Math.min(400, Math.max(50, (performance.now() - from) * 8));
    }, block.pause ?? 50);
  }

  // ---- Langkah alat ----

  function group(s) {
    if (s.group) return s.group;
    const g = { tools: [], label: el('span'), numbers: el('span', { className: 'numbers' }), body: el('div', { className: 'steps' }) };
    s.group = g;
    add(s, el('details', { className: 'group', open: expanded() }, el('summary', {}, g.label, g.numbers, icon('right')), g.body));
    return g;
  }

  function head(g) {
    // Yang belum selesai belum boleh disebut sudah dikerjakan.
    const all = g.tools.map((t) => t.data), data = g.tools.filter((t) => t.background || DONE.has(t.data.status)).map((t) => t.data), n = counts(data), failed = data.filter((d) => d.status === 'failed').length;
    g.label.textContent = data.length ? summarize(data) : all.length ? activity(all.at(-1)) : 'Thought process';
    g.numbers.replaceChildren(
      ...(n.added ? [el('span', { className: 'plus', textContent: `+${n.added}` })] : []),
      ...(n.removed ? [el('span', { className: 'minus', textContent: `-${n.removed}` })] : []),
      ...(failed ? [el('span', { className: 'minus', textContent: failed === data.length ? 'Failed' : `${failed} failed` })] : []));
  }

  function tool(s, update) {
    let t = s.tools.get(update.toolCallId);
    if (!t) {
      const g = group(s);
      t = { data: {}, group: g, node: el('details'), summary: el('summary'), body: el('div', { className: 'body' }) };
      t.node.append(t.summary, t.body);
      g.tools.push(t);
      s.tools.set(update.toolCallId, t);
      s.block = null;
      edit(s, () => g.body.append(t.node));
    }
    for (const key of ['title', 'kind', 'status', 'content', 'locations', 'rawInput']) if (update[key] != null) t.data[key] = update[key];
    t.background ||= isBackground(update);
    const { text, detail } = step(t.data);
    edit(s, () => {
      t.node.className = `tool ${t.data.status ?? 'pending'}`;
      const n = counts([t.data]), command = category(t.data) === 'ran';
      t.summary.replaceChildren(el('span', { className: 'what' }, text, ...(detail ? [' ', el(command ? 'code' : 'b', { textContent: detail })] : [])),
        ...(n.added ? [el('span', { className: 'plus', textContent: `+${n.added}` })] : []), ...(n.removed ? [el('span', { className: 'minus', textContent: `-${n.removed}` })] : []),
        ...(t.data.status === 'failed' ? [el('span', { className: 'minus', textContent: 'Failed' })] : []), icon('right'));
      if (update.content) t.body.replaceChildren(...update.content.flatMap(content));
      head(t.group);
    });
    // Perintah latar mengirim keluaran tiap detik, padahal agent sudah mengerjakan hal lain.
    if (!DONE.has(t.data.status) && !t.background) doing(s, activity(t.data));
  }

  function content(c) {
    if (c.type === 'diff') return [diffView(c.oldText, c.newText, null, langOf(c.path))];
    // Pratinjau perintah sudah tampil di judul.
    if (c.type !== 'content' || c._meta?.['cognition.ai/preview_is_shell_command'] || c.content?._meta?.['cognition.ai/preview_is_shell_command']) return [];
    const text = c.content.text ?? c.content.resource?.text;
    return text ? [el('pre', { textContent: text })] : [];
  }

  function plan(s, entries) {
    // Kartunya tetap di tempat selama satu giliran, supaya langkah di bawahnya tetap teringkas jadi satu.
    if (!s.plan) { s.plan = el('ul', { className: 'plan', ariaLabel: 'Tasks' }); split(s); add(s, s.plan); }
    edit(s, () => {
      s.plan.replaceChildren(...entries.map((e) => el('li', { className: e.status }, el('i', {}, ...(e.status === 'completed' ? [icon('check')] : [])), el('span', { textContent: e.content }))));
    });
  }

  // ---- Izin ----

  const label = (o) => ({ allow_once: 'Allow once', reject_once: 'Deny' })[o.optionId] ?? o.name;

  /** `from`: sesi yang meminta izin, kalau itu pembantu dari agent lain. */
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

  /** Pertanyaan dengan pilihan jawaban. `reply` menerima jawaban ACP. */
  function question(s, id, { message = '', requestedSchema }, reply) {
    const finish = (answer, text) => {
      if (!s.asks.delete(id)) return;
      reply(answer);
      edit(s, () => card.remove());
      note(s, text);
      answered(s);
    };
    const card = questionCard({ message, schema: requestedSchema, submit: (content, text) => finish({ action: 'accept', content }, `You answered: ${text}`), skip: () => finish({ action: 'decline' }, 'Question skipped') });
    s.asks.set(id, () => finish({ action: 'cancel' }, 'Question canceled'));
    add(s, card);
    doing(s, 'Waiting for your answer');
  }

  // ---- Baris status ----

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

  return { reset, add, after, suggest, suggestion, note, offer, switched, user, mark, stream, tool, plan, ask, question, doing, begin, finish };
}
