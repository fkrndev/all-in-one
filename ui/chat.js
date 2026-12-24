// Menggambar percakapan satu sesi. Semua fungsi menerima sesi `s` dengan `s.log` sebagai wadahnya.
import { el, markdown, diffView } from './render.js';
import { icon } from './icons.js';
import { menu } from './ui.js';
import { agent } from './agents.js';
import { describe, isAuto, isBackground } from './tasks.js';
import { questionCard } from './questions.js';
import { category, summarize, counts, step, activity, elapsed } from './summary.js';

const DONE = new Set(['completed', 'failed', 'stopped']);

export function chat({ scroll, isCurrent, watched, answered }) {
  function reset(s) {
    s.log ??= el('div', { className: 'log' });
    Object.assign(s, { block: null, group: null, plan: null, status: null, tools: new Map(), asks: new Map(), marker: null });
    s.log.replaceChildren();
  }

  /** Mengubah isi tanpa menggeser layar kalau pengguna sedang membaca ke atas. */
  function edit(s, change) {
    const follow = isCurrent(s) && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
    change();
    if (follow) scroll.scrollTop = scroll.scrollHeight;
  }

  const split = (s) => { s.block = null; s.group = null; };
  const add = (s, node) => edit(s, () => {
    // Garis "New" di atas hal pertama yang muncul selagi pengguna tidak melihat sesi ini.
    if (!s.marker && !s.loading && !watched(s) && node.matches('.agent, .group, .ask')) {
      s.marker = el('div', { className: 'new', role: 'separator' }, el('span', { textContent: 'New' }));
      s.log.append(s.marker);
    }
    s.log.append(node);
  });
  const note = (s, text, kind = '') => { split(s); add(s, el('div', { className: `note ${kind}`, textContent: text })); };

  // ---- Pesan ----

  const picture = (image) => el('img', { src: `data:${image.mimeType};base64,${image.data}`, alt: 'Attached image' });

  function user(s, { text = '', images = [], files = [], id = null }) {
    split(s);
    // Pesan susulan masih bagian dari giliran yang sama.
    if (!s.status) s.plan = null;
    s.marker?.remove();
    s.marker = null;
    const body = el('div', { className: 'text' }), bubble = el('div', { className: 'user' }, body);
    const more = el('button', { className: 'link', textContent: 'Show more', hidden: true });
    more.onclick = () => { more.textContent = bubble.classList.toggle('full') ? 'Show less' : 'Show more'; };
    bubble.append(more, ...files.map((f) => el('span', { className: 'file', textContent: f })), ...images.map(picture));
    // Tombol hanya muncul kalau pesannya memang terpotong.
    new ResizeObserver(() => { if (!bubble.classList.contains('full')) more.hidden = body.scrollHeight <= body.clientHeight + 1; bubble.classList.toggle('cut', !more.hidden); }).observe(body);
    add(s, bubble);
    s.block = { kind: 'user', id, text, body, queued: false };
    body.replaceChildren(...markdown(text));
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
    }
    const block = s.block;
    block.text += text;
    if (kind === 'agent') s.lastText = block.text;
    doing(s, kind === 'agent' ? 'Responding' : 'Thinking');
    if (block.queued) return;
    block.queued = true;
    // Paling sering satu kali gambar per 50 ms, berapa pun cepatnya potongan datang.
    setTimeout(() => {
      block.queued = false;
      edit(s, () => (kind === 'thought' ? (block.body.textContent = block.text) : block.body.replaceChildren(...markdown(block.text))));
    }, 50);
  }

  // ---- Langkah alat ----

  function group(s) {
    if (s.group) return s.group;
    const g = { tools: [], label: el('span'), numbers: el('span', { className: 'numbers' }), body: el('div', { className: 'steps' }) };
    s.group = g;
    add(s, el('details', { className: 'group' }, el('summary', {}, g.label, g.numbers, icon('right')), g.body));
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
    if (c.type === 'diff') return [diffView(c.oldText, c.newText)];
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

  function ask(s, id, { toolCall = {}, options }, reply) {
    if (toolCall.title) tool(s, toolCall);
    const known = s.tools.get(toolCall.toolCallId)?.data ?? {};
    const command = toolCall._meta?.['cognition.ai/editableCommand'] ?? known.rawInput?.command;
    const card = el('div', { className: 'ask', role: 'group' });
    const answer = (option) => {
      if (!s.asks.delete(id)) return;
      reply(option?.optionId ?? null);
      edit(s, () => card.remove());
      if (!option || option.kind.startsWith('reject')) note(s, `${option ? 'Denied' : 'Canceled'}: ${command ?? known.title ?? 'action'}`);
      answered(s);
    };
    const main = options.filter((o) => o.kind.endsWith('_once')), more = options.filter((o) => !o.kind.endsWith('_once'));
    card.append(el('strong', { textContent: command ? `Allow ${agent.name} to run this command?` : `Allow ${agent.name} to use ${known.title ?? 'this tool'}?` }));
    if (command) card.append(el('pre', { textContent: command }));
    const choices = el('div', { className: 'buttons' }, ...main.toReversed().map((o) => el('button', { textContent: label(o), className: o.kind === 'allow_once' ? 'primary' : '', onclick: () => answer(o) })));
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

  return { reset, note, user, stream, tool, plan, ask, question, begin, finish };
}
