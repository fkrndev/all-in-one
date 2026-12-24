
import { writeFileSync } from 'node:fs'; import { start } from './lib.mjs';
const h = await start('tes s'), { js } = h;
await h.run(async () => {
  for (const tune of ['horizon', 'aurora', 'pulse', 'cascade', 'summit']) for (const kind of ['urgent', 'done']) {
    const r = JSON.parse(await js(`(async () => { const { play } = await import('./sounds.js'), R = 48000, c = new OfflineAudioContext(1, R * 5, R); play(c, '${kind}', '${tune}'); const d = (await c.startRendering()).getChannelData(0);
      let peak = 0, bend = 0, all = 0; for (let i = 0; i < d.length; i++) { peak = Math.max(peak, Math.abs(d[i])); all += d[i] * d[i]; if (i > 1) bend = Math.max(bend, Math.abs(d[i] - 2 * d[i - 1] + d[i - 2])); }
      const f = new OfflineAudioContext(1, R * 5, R), b = f.createBuffer(1, d.length, R); b.copyToChannel(d, 0); const s = f.createBufferSource(); s.buffer = b; let n = s; for (let i = 0; i < 4; i++) { const p = f.createBiquadFilter(); p.type = 'highpass'; p.frequency.value = 10000; n.connect(p); n = p; } n.connect(f.destination); s.start(); const x = (await f.startRendering()).getChannelData(0); let hiss = 0; for (const v of x) hiss += v * v;
      let tail = 0; for (let i = d.length - R / 2; i < d.length; i++) tail = Math.max(tail, Math.abs(d[i]));
      const pcm = new Int16Array(d.length); for (let i = 0; i < d.length; i++) pcm[i] = d[i] * 32767; let t = ''; const u = new Uint8Array(pcm.buffer); for (let i = 0; i < u.length; i += 8192) t += String.fromCharCode(...u.subarray(i, i + 8192));
      return JSON.stringify({ peak, bend, hiss: 10 * Math.log10(hiss / all), tail, wav: btoa(t) }); })()`));
    const pcm = Buffer.from(r.wav, 'base64'), head = Buffer.alloc(44); head.write('RIFF'); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(96000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40); writeFileSync(`${h.dir}\\${tune}-${kind}.wav`, Buffer.concat([head, pcm]));
    const good = r.peak < 0.9 && r.peak > 0.2 && r.bend < 0.08 && r.hiss < -55 && r.tail < 0.002; console.log(good ? 'OK  ' : 'PERIKSA', tune, kind, `puncak ${r.peak.toFixed(2)}, lonjakan ${r.bend.toFixed(4)}, di atas 10 kHz ${r.hiss.toFixed(0)} dB, ekor ${r.tail.toFixed(4)}`); if (!good) process.exitCode = 1;
  }
});
