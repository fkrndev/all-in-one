// Suara dan notifikasi saat agent butuh pengguna atau selesai bekerja.
import { play } from './sounds.js';

const { invoke } = window.__TAURI__.core;

/** Apakah jawaban terakhir agent berakhir dengan pertanyaan untuk pengguna. */
export function asksUser(text) {
  const last = text.replace(/```[^]*?```|`[^`]*`|https?:\/\/\S+/g, '').trim().split(/\n\s*\n/).pop() ?? '';
  return /\?[\s"'”’)*_`]*$/.test(last) || /\?/.test(last.split('\n').pop());
}

export function alarm({ setting, failed }) {
  let sound = null, ringing = false, focused = true;
  // Sesi yang masih menunggu pengguna; alarm berbunyi selama daftar ini berisi dan Duet tidak dilihat.
  const waiting = new Set();

  async function sing(kind, ringtone = setting('ringtone')) {
    sound ??= new AudioContext();
    // Tanpa menunggu, awal nada pertama terpotong saat perangkat suara baru dibangunkan.
    await sound.resume();
    play(sound, kind, ringtone, setting('volume'));
  }
  const urgentSound = () => setting('sound') && sing('urgent'), doneSound = () => setting('sound') && sing('done');

  function quiet() {
    if (ringing) invoke('stop_ring');
    ringing = false;
  }

  function send(s, title, body, urgent) {
    invoke('notify', { session: s.id, title, body: body.slice(0, 200), urgent, toast: setting('toast') }).catch(failed);
  }

  return {
    /** Agent tidak bisa lanjut tanpa pengguna: bunyi berulang sampai Duet dibuka. */
    needsUser(s, title, body) {
      urgentSound();
      if (focused) return;
      waiting.add(s);
      send(s, title, body, true);
      if (!setting('repeat')) return;
      // Kejadian baru memulai hitungan lima menit dari awal lagi.
      ringing = true;
      invoke('start_ring');
    },
    /** Tugas selesai: bunyi sekali. */
    finished(s, title, body) {
      doneSound();
      if (!focused) send(s, title, body, false);
    },
    answered(s) { waiting.delete(s); if (!waiting.size) quiet(); },
    focus(now) {
      focused = now;
      if (!now) return;
      waiting.clear();
      quiet();
      invoke('calm');
    },
    ring() { if (ringing) urgentSound(); },
    preview: sing,
  };
}
