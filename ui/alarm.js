// Sounds and notifications when an agent needs the user or is done.
import { play } from './sounds.js';

const { invoke } = window.__TAURI__.core;

/** Whether the agent's last answer ends with a question for the user. */
export function asksUser(text) {
  const last = text.replace(/```[^]*?```|`[^`]*`|https?:\/\/\S+/g, '').trim().split(/\n\s*\n/).pop() ?? '';
  return /\?[\s"'”’)*_`]*$/.test(last) || /\?/.test(last.split('\n').pop());
}

export function alarm({ setting, failed, present, watching = () => false }) {
  let calling = null, sound = null, playing = null, ringing = false, shown = false;
  // Sessions still waiting for the user; the alarm rings while this list is not empty and nobody looks at All in One Code.
  const waiting = new Set();

  /** Plays one sound, replacing the one that is playing. The result is its length in seconds. */
  async function sing(kind, id = setting(setting('same') ? 'urgent' : kind)) {
    sound ??= new AudioContext();
    playing?.stop();
    playing = null;
    // Without a pause, the start of the first note is cut off while the sound device wakes up.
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

  /** Takes the notifications off the screen and out of the notification center. */
  function clear() {
    if (!shown) return;
    shown = false;
    invoke('calm');
  }

  function send(s, title, body, urgent) {
    shown = true;
    invoke('notify', { session: s.id, title, body: body.slice(0, 200), urgent, toast: setting('toast') }).catch(failed);
  }

  return {
    /** The agent cannot go on without the user: ring repeatedly until All in One Code is opened. */
    async needsUser(s, title, body) {
      if (watching(s)) return;
      if (present()) return ring('urgent');
      waiting.add(s);
      send(s, title, body, true);
      ringing = true;
      const length = await ring('urgent');
      // While the sound was being prepared, the user may have come back.
      if (!ringing) { playing?.stop(); return; }
      // Something new starts the five minutes over.
      if (setting('repeat') && length) invoke('start_ring', { seconds: Math.max(length + 1.5, 4) });
    },
    /** A task is done: ring once unless the user is just using that session, and do not cut off an alarm that is ringing. */
    finished(s, title, body) {
      if (watching(s)) return;
      if (!ringing) ring('done');
      if (!present()) send(s, title, body, false);
    },
    answered(s) { if (waiting.delete(s) && !waiting.size) { quiet(); clear(); } },
    /** The user is back in All in One Code. */
    back() {
      clear();
      waiting.clear();
      quiet();
    },
    ring() { if (ringing) ring('urgent'); },
    /** Someone calls: rings until this is told that it is over, with `null`. */
    calls(name) {
      if (!name) { if (calling) { clearInterval(calling); calling = null; playing?.stop(); playing = null; if (!waiting.size) clear(); } return; }
      if (calling) return;
      ring('urgent');
      calling = setInterval(() => ring('urgent'), 4000);
      if (!present()) send({ id: 'whatsapp' }, name, 'Is calling you on WhatsApp', true);
    },
    preview: sing,
  };
}
