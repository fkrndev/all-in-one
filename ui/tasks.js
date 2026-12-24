// Fungsi murni: melacak perintah yang dijalankan Devin di latar belakang.
const M = 'cognition.ai/';

/** Memperbarui `tasks` (id → tugas) dari satu pembaruan langkah alat. `live` salah saat riwayat dimuat. */
export function track(tasks, u, live, now = Date.now()) {
  const meta = u._meta ?? {}, raw = meta[`${M}backgroundShellId`], id = raw == null ? null : String(raw);
  if (id && meta[`${M}kill`]) return end(tasks.get(id), null, now);
  // ID bisa terpakai lagi; penanda `background` membedakannya dari langkah yang hanya membaca keluarannya.
  const before = tasks.get(id), reused = before?.end != null && before.call !== u.toolCallId && meta[`${M}background`] === true;
  if (reused) { tasks.delete(id); tasks.set(`${id} ${before.call}`, before); }
  if (id && !tasks.has(id)) {
    const command = meta[`${M}backgroundCommand`] ?? u.rawInput?.command ?? u.title ?? 'Command';
    tasks.set(id, { kind: 'command', id, call: u.toolCallId, command, start: now, end: live ? null : now, code: null, stopping: false });
  }
  const exit = meta.terminal_exit;
  if (!exit && u.status !== 'failed') return;
  for (const t of tasks.values()) if (t.call === u.toolCallId) end(t, exit?.exit_code ?? null, now);
}

export function end(task, code = null, now = Date.now()) {
  if (task && task.end === null) Object.assign(task, { end: now, code });
}

export const isBackground = (u) => u._meta?.[`${M}backgroundShellId`] != null || u._meta?.[`${M}background`] === true;

/** Awalan pesan yang dikirim All in One Code sendiri; dipakai juga untuk mengenalinya saat riwayat dimuat. */
export const AUTO = '[Automatic message from All in One Code]';
/** Termasuk pesan dari sebelum aplikasi ini berganti nama. */
export const isAuto = (text) => text.startsWith(AUTO) || text.startsWith('[Automatic message from Duet]');
const TAIL = 2000;

/** Sejak versi ini Devin bangun sendiri saat perintah latarnya selesai. */
export function wakesItself(version, since = [3000, 18, 2]) {
  const parts = (version ?? '').split('.').map(Number);
  if (parts.length < 3 || parts.some(Number.isNaN)) return false;
  const i = since.findIndex((n, at) => n !== parts[at]);
  return i < 0 || parts[i] > since[i];
}

/** Kabar untuk agent bahwa perintah latarnya selesai. list: { id, command, code, output }. */
export function report(list) {
  const one = ({ kind, id, command, code, output }) => {
    const tail = output.trim().split('\n').slice(-20).join('\n').slice(-TAIL);
    if (kind === 'agent') return `Subagent: ${command}\nAgent ID: ${id}\nResult: ${code ? 'failed' : 'finished'}\n${tail ? `Summary:\n${tail}` : 'It returned no summary.'}`;
    return `Command: ${command}\nShell ID: ${id}\nExit code: ${code ?? 'unknown'}\n${tail ? `Last output:\n\`\`\`\n${tail}\n\`\`\`` : 'It printed nothing.'}`;
  };
  return `${AUTO} ${list.length === 1 ? 'Something you started in the background has finished.' : `${list.length} things you started in the background have finished.`}\n\n${list.map(one).join('\n\n')}\n\nContinue the task if this result matters for it. Otherwise reply in one short sentence.`;
}

const CUT = 'Your last response was cut off because it reached the output limit.';
const STEPS = 'You reached the step limit of one turn.';
/** Pesan untuk agent yang jawabannya terpotong. Yang sering terpotong biasanya berpikir terlalu panjang sebelum bertindak. */
export const resume = (times, why = 'max_tokens') => `${AUTO} ${why === 'max_tokens' ? CUT : STEPS} Continue from where it stopped, without starting over or repeating yourself. ${times > 1 ? 'This has happened several times in a row, so do not think it through again: take the next concrete step now, or write down what you have so far.' : 'Keep your reasoning short and work in smaller steps.'}`;

/** Baris singkat untuk percakapan, dari isi pesan yang sama. */
export function describe(text) {
  if (text.includes(CUT)) return 'The answer was cut off at the output limit. Continuing.';
  if (text.includes(STEPS)) return 'The step limit of one turn was reached. Continuing.';
  const names = [...text.matchAll(/^Command: (.*)\nShell ID: .*\nExit code: (.*)$/gm)].map((m) => `${m[1]} (exit ${m[2]})`);
  names.push(...[...text.matchAll(/^Subagent: (.*)\nAgent ID: .*\nResult: (.*)$/gm)].map((m) => `${m[1]} (subagent ${m[2]})`));
  return `Background ${names.length === 1 ? 'task' : 'tasks'} finished: ${names.join(', ')}`;
}
