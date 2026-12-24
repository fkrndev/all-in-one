// Suara dan notifikasi saat agent butuh pengguna atau selesai bekerja.
import { play } from './sounds.js';

const { invoke } = window.__TAURI__.core;

/** Apakah jawaban terakhir agent berakhir dengan pertanyaan untuk pengguna. */
export function asksUser(text) {
  const last = text.replace(/```[^]*?```|`[^`]*`|https?:\/\/\S+/g, '').trim().split(/\n\s*\n/).pop() ?? '';
  return /\?[\s"'”’)*_`]*$/.test(last) || /\?/.test(last.split('\n').pop());
}

export function alarm({ setting, failed, present }) {
  let sound = null, playing = null, ringing = false;
  // Sesi yang masih menunggu pengguna; alarm berbunyi selama daftar ini berisi dan All in One Code tidak dilihat.
  const waiting = new Set();

  /** Memutar satu suara, menggantikan yang sedang berbunyi. Hasilnya panjang suaranya dalam detik. */
  async function sing(kind, id = setting(kind)) {
    sound ??= new AudioContext();
    playing?.stop();
    playing = null;
    // Tanpa menunggu, awal nada pertama terpotong saat perangkat suara baru dibangunkan.
    await sound.resume();
    const now = await play(sound, kind, id, setting('volume'));
    playing?.stop();
    playing = now;
    return now.length;
  }
  const ring = async (kind) => (setting('sound') ? sing(kind) : 0);

  function quiet() {
    if (!ringing) return;
    ringing = false;
    invoke('stop_ring');
    playing?.stop();
    playing = null;
  }

  function send(s, title, body, urgent) {
    invoke('notify', { session: s.id, title, body: body.slice(0, 200), urgent, toast: setting('toast') }).catch(failed);
  }

  return {
    /** Agent tidak bisa lanjut tanpa pengguna: bunyi berulang sampai All in One Code dibuka. */
    async needsUser(s, title, body) {
      if (present()) return ring('urgent');
      waiting.add(s);
      send(s, title, body, true);
      ringing = true;
      const length = await ring('urgent');
      // Selama suaranya disiapkan, pengguna bisa saja sudah kembali.
      if (!ringing) { playing?.stop(); return; }
      // Kejadian baru memulai hitungan lima menit dari awal lagi.
      if (setting('repeat') && length) invoke('start_ring', { seconds: length + 1.5 });
    },
    /** Tugas selesai: bunyi sekali, dan tidak memotong alarm yang sedang berbunyi. */
    finished(s, title, body) {
      if (!ringing) ring('done');
      if (!present()) send(s, title, body, false);
    },
    answered(s) { waiting.delete(s); if (!waiting.size) quiet(); },
    /** Pengguna kembali ke All in One Code. */
    back() {
      if (!waiting.size) return;
      waiting.clear();
      quiet();
      invoke('calm');
    },
    ring() { if (ringing) ring('urgent'); },
    preview: sing,
  };
}
