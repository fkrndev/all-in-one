// Riwayat satu percakapan per giliran, disimpan sebagai Blob supaya tidak menetap di memori halaman. Yang digambar hanya
// giliran terakhir; sisanya digambar dari sini saat pengguna menggulir ke atas. Agent menyimpan konteksnya sendiri.
import { isAuto } from './tasks.js';

const TEXT = new Set(['agent_message_chunk', 'agent_thought_chunk']);
export const KINDS = new Set(['user_message_chunk', ...TEXT, 'tool_call', 'tool_call_update', 'plan', 'agent_switch']);

/** ID pesan dari agent, atau tanda dari aplikasi untuk pesan yang baru dikirim. */
export const markIn = (u) => u._meta?.['cognition.ai/clientMessageId'] ?? u._meta?.mark ?? null;

/** Giliran 0 berisi apa pun sebelum pesan pertama; giliran `n` dimulai oleh pesan pengguna ke-`n`. */
export function past() {
  const turns = [{ live: [], sealed: [] }];
  let last = null;
  const idOf = markIn;

  function add(u) {
    const user = u.sessionUpdate === 'user_message_chunk', auto = user && isAuto(u.content?.text ?? '');
    if (user && !auto && !(last?.user && last.id === idOf(u))) turns.push({ live: [], sealed: [] });
    const { live } = turns.at(-1), before = live.at(-1);
    // Jawaban datang sepotong-sepotong; potongannya disatukan.
    if (TEXT.has(u.sessionUpdate) && before?.sessionUpdate === u.sessionUpdate && before.content?.type === 'text' && u.content?.type === 'text') before.content.text += u.content.text;
    else live.push(TEXT.has(u.sessionUpdate) ? { sessionUpdate: u.sessionUpdate, content: { ...u.content } } : u);
    last = { user: user && !auto, id: idOf(u) };
  }
  return {
    add,
    get count() { return turns.length - 1; },
    /** Memindahkan yang sudah selesai ke luar memori halaman. */
    seal() { for (const t of turns) if (t.live.length) { t.sealed.push(new Blob([JSON.stringify(t.live)])); t.live = []; } },
    async read(from, to) {
      const out = [];
      for (const t of turns.slice(from, to)) { for (const b of t.sealed) out.push(...JSON.parse(await b.text())); out.push(...t.live); }
      return out;
    },
  };
}

/** Alat yang sudah selesai digabung dari pembaruannya, tanpa simpul tampilan. */
export function merge(known, u) {
  const data = known.get(u.toolCallId) ?? {};
  for (const key of ['title', 'kind', 'status', 'content', 'locations', 'rawInput']) if (u[key] != null) data[key] = u[key];
  known.set(u.toolCallId, data);
  return data;
}
