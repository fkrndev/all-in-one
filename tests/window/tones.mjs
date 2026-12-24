// Every sound must be audible, not distorted, and end in silence; also the fallback notes when a file is missing.
import { start } from './lib.mjs';
const h = await start('tes s'), { js } = h;
await h.run(async () => {
  const list = JSON.parse(await js(`(async () => { const { SOUNDS, play } = await import('./sounds.js'), R = 48000, out = [];
    const measure = async (kind, id, file) => { const c = new OfflineAudioContext(1, R * 9, R), { length } = await play(c, kind, id, 1), d = (await c.startRendering()).getChannelData(0); let peak = 0, tail = 0; for (const x of d) peak = Math.max(peak, Math.abs(x)); for (let i = Math.min(d.length, Math.ceil((length + 0.1) * R)); i < d.length; i++) tail = Math.max(tail, Math.abs(d[i])); out.push({ kind, id, file, length, peak, tail }); };
    for (const kind of ['urgent', 'done']) for (const { id } of SOUNDS[kind]) await measure(kind, id, (await fetch('sounds/' + id + '.mp3')).headers.get('content-type')?.startsWith('audio') ?? false);
    const real = window.fetch; window.fetch = () => Promise.reject(new Error('does not exist')); const fresh = await import('./sounds.js?cadangan'); for (const kind of ['urgent', 'done']) { const c = new OfflineAudioContext(1, R * 5, R), { length } = await fresh.play(c, kind), d = (await c.startRendering()).getChannelData(0); let peak = 0; for (const x of d) peak = Math.max(peak, Math.abs(x)); out.push({ kind, id: 'cadangan', file: false, length, peak, tail: Math.abs(d.at(-1)) }); } window.fetch = real;
    return JSON.stringify(out); })()`));
  for (const s of list) { const good = s.peak > 0.2 && s.peak < 0.97 && s.tail < 0.002 && s.length < (s.kind === 'urgent' ? 9 : 3); console.log(good ? 'OK  ' : 'PERIKSA', s.kind, s.id, s.file ? 'Pixabay' : 'buatan', `${s.length.toFixed(1)} dtk, puncak ${s.peak.toFixed(2)}`); if (!good) process.exitCode = 1; }
});
