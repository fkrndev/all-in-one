// Dijalankan dengan Node.js. Membaca sesi Claude lewat Agent SDK resmi, dan menghapus satu sesi kalau diminta.
const [url, what, id, dir] = process.argv.slice(1);
const { listSessions, getSessionMessages, deleteSession } = await import(url);
const MAX_TEXT = 60_000, MAX_IMAGE = 3_000_000;
let images = 12_000_000;

/** Isi yang hanya memberatkan tampilan dipotong: keluaran panjang, dan gambar yang terlalu banyak. */
function light(block, inside = false) {
  if (block?.type === 'image') {
    const size = block.source?.data?.length ?? 0;
    if (inside || !size || size > MAX_IMAGE || (images -= size) < 0) return { type: 'text', text: '[image]' };
    return block;
  }
  if (block?.type === 'text' && inside && block.text.length > MAX_TEXT) return { ...block, text: `… ${block.text.slice(-MAX_TEXT)}` };
  if (block?.type === 'tool_result') {
    const { content } = block;
    return { ...block, content: Array.isArray(content) ? content.map((b) => light(b, true)) : typeof content === 'string' && content.length > MAX_TEXT ? `… ${content.slice(-MAX_TEXT)}` : content };
  }
  return block;
}

let out;
if (what === 'list') {
  out = (await listSessions({ includeProgrammatic: false })).filter((s) => s.cwd && !s.archived)
    .map((s) => ({ id: s.sessionId, cwd: s.cwd, title: s.customTitle || s.summary || s.firstPrompt || '', updatedAt: new Date(s.lastModified).toISOString() }));
} else if (what === 'delete') {
  // Yang memang tidak ada tidak perlu dihapus.
  await deleteSession(id, { dir }).catch((e) => { if (!/not found/i.test(e?.message)) throw e; });
  out = {};
} else {
  out = (await getSessionMessages(id, { dir })).map(({ type, uuid, message, parent_tool_use_id, is_meta, isCompactSummary }) => ({
    type, uuid, parent_tool_use_id, is_meta, isCompactSummary,
    message: { id: message?.id, content: Array.isArray(message?.content) ? message.content.map((b) => light(b)) : message?.content },
  }));
}
process.stdout.write(JSON.stringify(out));
