// Ringtone yang disintesis langsung, tanpa berkas suara: nada bel berlapis dengan gema halus.
const note = (name) => {
  const [, letter, sharp, octave] = name.match(/^([A-G])(#?)(\d)$/);
  return 440 * 2 ** (({ C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[letter] + (sharp ? 1 : 0)) / 12 + (octave - 4));
};

// Lapisan bel: kelipatan frekuensi, kekuatan, lama bunyi. Lapisan atas cepat hilang, jadi terdengar lembut.
const BELL = [[1, 1, 1.1], [2, 0.28, 0.6], [3.01, 0.1, 0.25], [5.02, 0.04, 0.12]];
const GLASS = [[1, 1, 1.6], [2.76, 0.12, 0.5], [5.4, 0.03, 0.15]];
const WOOD = [[1, 1, 0.5], [3.93, 0.22, 0.12], [9.2, 0.03, 0.05]];
// Seperti piano yang palunya dilapisi kain: hampir nada murni, dengan sedikit nada bawah yang hangat.
const FELT = [[1, 1, 1.4], [0.5, 0.16, 1.2], [2, 0.07, 0.5]];
const SOFT = [[1, 1, 0.8], [2, 0.12, 0.4]];

// `urgent` berulang sampai Duet dibuka, `done` sekali saja. Isinya [nada, mulai (detik), kekuatan].
export const RINGTONES = {
  horizon: {
    name: 'Horizon', about: 'Soft and warm, like a felt piano', layers: FELT, level: 1.15, attack: 0.028, brightness: 1800,
    urgent: [['D4', 0, 0.8], ['A4', 0.18, 0.8], ['D5', 0.36, 0.9], ['F#5', 0.54, 1], ['E5', 1.0, 0.9], ['D5', 1.18, 0.8], ['A4', 1.36, 0.8], ['D5', 1.6, 0.9]],
    pad: [['D4', 0, 2.2], ['A4', 0, 2.2]], done: [['A4', 0, 0.8], ['D5', 0.17, 0.9]],
  },
  aurora: {
    name: 'Aurora', about: 'Slow, glassy tones', layers: GLASS, level: 0.95,
    urgent: [['E5', 0, 0.8], ['B5', 0.3, 0.8], ['G#6', 0.6, 0.9], ['F#6', 1.1, 0.8], ['B5', 1.4, 0.7]],
    pad: [['E4', 0, 2.2], ['B4', 0.3, 2]], done: [['E6', 0, 0.7], ['B6', 0.2, 0.5]],
  },
  pulse: {
    name: 'Pulse', about: 'Short double pulses, easy to notice', layers: SOFT, level: 0.8,
    urgent: [0, 0.2, 0.9, 1.1].flatMap((at) => [['A5', at, 0.8], ['C#6', at, 0.7]]).concat([['E6', 0.4, 0.8], ['E6', 1.3, 0.8]]),
    pad: [], done: [['A5', 0, 0.7], ['E6', 0.12, 0.7]],
  },
  cascade: {
    name: 'Cascade', about: 'A falling run of bells', layers: BELL, level: 0.95,
    urgent: [['B6', 0, 0.6], ['G6', 0.12, 0.7], ['E6', 0.24, 0.8], ['D6', 0.36, 0.8], ['B5', 0.48, 0.9], ['G5', 0.6, 1], ['D6', 1.1, 0.8], ['G6', 1.25, 0.8]],
    pad: [['G4', 0.6, 1.5], ['D5', 0.6, 1.5]], done: [['G6', 0, 0.6], ['D6', 0.12, 0.8]],
  },
  summit: {
    name: 'Summit', about: 'Bright wooden marimba', layers: WOOD, level: 1.35,
    urgent: [['C5', 0, 0.9], ['G5', 0.13, 0.9], ['C6', 0.26, 1], ['E6', 0.39, 1], ['C5', 0.9, 0.9], ['G5', 1.03, 0.9], ['D6', 1.16, 1], ['G6', 1.29, 1]],
    pad: [], done: [['G5', 0, 0.9], ['C6', 0.11, 1]],
  },
};
export const DEFAULT_RINGTONE = 'horizon';

/** Memainkan satu ringtone dan mengembalikan waktu selesainya. */
export function play(context, kind, ringtone = DEFAULT_RINGTONE, loudness = 1) {
  const start = context.currentTime + 0.03, tune = RINGTONES[ringtone] ?? RINGTONES[DEFAULT_RINGTONE];
  const mix = context.createGain(), soft = context.createBiquadFilter(), echo = context.createDelay(1), feedback = context.createGain(), wet = context.createGain();
  mix.gain.value = 0.3 * tune.level * loudness;
  soft.type = 'lowpass';
  soft.frequency.value = tune.brightness ?? 5200;
  echo.delayTime.value = 0.19;
  feedback.gain.value = 0.32;
  wet.gain.value = 0.28;
  mix.connect(soft);
  soft.connect(context.destination);
  soft.connect(echo).connect(wet).connect(context.destination);
  echo.connect(feedback).connect(echo);

  // Awal dan akhir yang melandai sampai benar-benar nol mencegah bunyi "klik".
  const tone = (frequency, at, attack, length, level) => {
    const source = context.createOscillator(), volume = context.createGain();
    source.frequency.value = frequency;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(level, at + attack);
    volume.gain.exponentialRampToValueAtTime(level * 0.001, at + length - 0.03);
    volume.gain.linearRampToValueAtTime(0, at + length);
    source.connect(volume).connect(mix);
    source.start(at);
    source.stop(at + length);
    return at + length;
  };
  let end = start;
  // Lapisan di atas 9 kHz hanya terdengar sebagai desis di pengeras suara laptop.
  for (const [name, at, strength] of tune[kind]) for (const [ratio, level, length] of tune.layers) if (note(name) * ratio < 9000) end = Math.max(end, tone(note(name) * ratio, start + at, tune.attack ?? 0.008, length, level * strength));
  if (kind === 'urgent') for (const [name, at, length] of tune.pad) end = Math.max(end, tone(note(name), start + at, 0.15, length, 0.2));
  return end;
}
