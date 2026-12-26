// Alarm sounds from Pixabay; credits are in sounds/CREDITS.md. When a file cannot be loaded, All in One Code
// plays notes of its own, made at the bottom of this file.
const PAGE = 'https://pixabay.com/sound-effects/';

/** `urgent` repeats until All in One Code is opened, `done` plays once. The first of each is the default. */
export const SOUNDS = {
  urgent: [
    { id: 'ringtone-023', name: 'Mellow', about: 'Soft and low', by: 'Universfield', page: `${PAGE}film-special-effects-ringtone-023-376906/` },
    { id: 'marimba-2', name: 'Marimba', about: 'Warm and wooden', by: 'floraphonic', page: `${PAGE}musical-marimba-ringtone-2-185153/` },
    { id: 'ringtone-030', name: 'Drift', about: 'Slow and calm', by: 'Universfield', page: `${PAGE}musical-ringtone-030-437513/` },
    { id: 'minimalist', name: 'Minimalist', about: 'Simple melody', by: 'DRAGON-STUDIO', page: `${PAGE}musical-minimalist-ringtone-450452/` },
    { id: 'incoming-call', name: 'Incoming call', about: 'Like a phone call', by: 'Chrysalyn', page: `${PAGE}film-special-effects-incoming-phone-call-sound-from-a-modern-smartphone-528472/` },
  ],
  done: [
    { id: 'soft-muted', name: 'Muted', about: 'Soft and low', by: 'Chrysalyn', page: `${PAGE}technology-short-soft-muted-notification-sound-547377/` },
    { id: 'soft-notification-1', name: 'Breeze', about: 'Barely there', by: 'Universfield', page: `${PAGE}film-special-effects-soft-notification-131438/` },
    { id: 'soft-notification-2', name: 'Drop', about: 'Short and round', by: 'Universfield', page: `${PAGE}film-special-effects-soft-notification-146623/` },
    { id: 'soft-chime', name: 'Chime', about: 'Gentle chime', by: 'Turning_Pages', page: `${PAGE}film-special-effects-soft-notification-chime-654289/` },
    { id: 'soft-bell', name: 'Bell', about: 'Clear, easy to notice', by: 'Universfield', page: `${PAGE}technology-soft-bell-ding-485895/` },
  ],
};

/** Own sounds are named `own:` and their file. A whole song is cut: `done` should not go on for minutes. */
export const OWN = 'own:';
const LONGEST = { urgent: 30, done: 15 };
const loaded = new Map();
export const forget = (id) => loaded.delete(id);
function load(context, id) {
  if (id.startsWith(OWN) && !loaded.has(id)) loaded.set(id, window.__TAURI__.core.invoke('read_sound', { name: id.slice(OWN.length) }).then((data) => context.decodeAudioData(data)).catch(() => null));
  if (!loaded.has(id)) loaded.set(id, fetch(`sounds/${id}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((data) => context.decodeAudioData(data)).catch(() => null));
  return loaded.get(id);
}

/** Plays one sound. The result: its length in seconds, and `stop` to fade it out early. */
export async function play(context, kind, id, loudness = 1) {
  const buffer = await load(context, id.startsWith(OWN) || Object.values(SOUNDS).flat().some((s) => s.id === id) ? id : SOUNDS[kind][0].id);
  const volume = context.createGain(), start = context.currentTime + 0.03;
  volume.gain.value = loudness;
  volume.connect(context.destination);
  let length;
  if (buffer) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(volume);
    length = Math.min(buffer.duration, LONGEST[kind]);
    source.start(start);
    if (buffer.duration > length) { volume.gain.setTargetAtTime(0, start + length - 1, 0.3); source.stop(start + length + 0.5); }
  } else length = tune(context, volume, kind, start);
  return {
    length,
    stop() {
      volume.gain.setTargetAtTime(0, context.currentTime, 0.04);
      setTimeout(() => volume.disconnect(), 250);
    },
  };
}

// ---- Fallback notes: like a piano with cloth on its hammers ----

const NOTES = { D4: 293.66, A4: 440, D5: 587.33, E5: 659.26, 'F#5': 739.99 };
const LAYERS = [[1, 1, 1.4], [0.5, 0.16, 1.2], [2, 0.07, 0.5]];
const TUNES = {
  urgent: [['D4', 0, 0.8], ['A4', 0.18, 0.8], ['D5', 0.36, 0.9], ['F#5', 0.54, 1], ['E5', 1, 0.9], ['D5', 1.18, 0.8], ['A4', 1.36, 0.8], ['D5', 1.6, 0.9]],
  done: [['A4', 0, 0.8], ['D5', 0.17, 0.9]],
};

function tune(context, output, kind, start) {
  const mix = context.createGain();
  mix.gain.value = 0.35;
  mix.connect(output);
  let end = 0;
  for (const [name, at, strength] of TUNES[kind]) for (const [ratio, level, length] of LAYERS) {
    const source = context.createOscillator(), volume = context.createGain(), from = start + at;
    source.frequency.value = NOTES[name] * ratio;
    // A start and end that slope all the way to zero prevent a "click".
    volume.gain.setValueAtTime(0, from);
    volume.gain.linearRampToValueAtTime(level * strength, from + 0.028);
    volume.gain.exponentialRampToValueAtTime(level * strength * 0.001, from + length - 0.03);
    volume.gain.linearRampToValueAtTime(0, from + length);
    source.connect(volume).connect(mix);
    source.start(from);
    source.stop(from + length);
    end = Math.max(end, at + length);
  }
  return end;
}
