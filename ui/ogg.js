// Turns a recording into the kind of file WhatsApp uses for voice messages: Opus in Ogg, mono at 16 kHz.

const TABLE = Uint32Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });
const sum = (bytes) => { let r = 0; for (const b of bytes) r = ((r << 8) ^ TABLE[((r >>> 24) ^ b) & 255]) >>> 0; return r; };
const word = (text) => [...text].map((c) => c.charCodeAt(0));
/** What an Opus encoder needs to settle, in samples at 48 kHz. Players leave it out. */
const SKIP = 312;

/** One page. `at` is the time at its end, in samples at 48 kHz; `kind` is 2 for the first and 4 for the last page. */
function page(packets, at, number, kind) {
  const sizes = packets.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]), body = packets.reduce((n, p) => n + p.length, 0), out = new Uint8Array(27 + sizes.length + body), view = new DataView(out.buffer);
  out.set(word('OggS'));
  out[5] = kind;
  view.setBigUint64(6, BigInt(at), true);
  view.setUint32(14, 0x41494f31, true);
  view.setUint32(18, number, true);
  out[26] = sizes.length;
  out.set(sizes, 27);
  let place = 27 + sizes.length;
  for (const p of packets) { out.set(p, place); place += p.length; }
  view.setUint32(22, sum(out), true);
  return out;
}
/** `packets` of 20 ms each, `samples` at 16 kHz in all. */
export function ogg(packets, samples) {
  const head = new Uint8Array(19), view = new DataView(head.buffer), pages = [];
  head.set(word('OpusHead'));
  head[8] = 1;
  head[9] = 1;
  view.setUint16(10, SKIP, true);
  view.setUint32(12, 16000, true);
  pages.push(page([head], 0, 0, 2), page([new Uint8Array([...word('OpusTags'), 3, 0, 0, 0, ...word('aio'), 0, 0, 0, 0])], 0, 1, 0));
  for (let i = 0; i < packets.length; i += 50) {
    const last = i + 50 >= packets.length;
    pages.push(page(packets.slice(i, i + 50), last ? Math.min(packets.length * 960, samples * 3 + SKIP) : (i + 50) * 960, pages.length, last ? 4 : 0));
  }
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let place = 0;
  for (const p of pages) { out.set(p, place); place += p.length; }
  return out;
}

/** `pcm`: 16-bit samples at 16 kHz. */
export async function encode(pcm) {
  const packets = [], step = 320, config = { codec: 'opus', sampleRate: 16000, numberOfChannels: 1, bitrate: 24000, opus: { frameDuration: 20000, application: 'voip' } };
  let failed = null;
  const encoder = new AudioEncoder({ output(chunk) { const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); packets.push(data); }, error(e) { failed = e; } });
  encoder.configure(config);
  // Some silence at the end, so that the encoder gives the last words back too.
  const whole = new Int16Array(Math.ceil((pcm.length + SKIP / 3) / step) * step);
  whole.set(pcm);
  for (let i = 0; i < whole.length; i += 16000) {
    const data = whole.slice(i, i + 16000), sound = new AudioData({ format: 's16', sampleRate: 16000, numberOfFrames: data.length, numberOfChannels: 1, timestamp: (i / 16000) * 1e6, data });
    encoder.encode(sound);
    sound.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  return ogg(packets, pcm.length);
}

/** 64 bars from 0 to 100, as WhatsApp draws them. */
export function waveform(pcm) {
  const size = Math.max(1, pcm.length / 64), bars = Array.from({ length: 64 }, (_, i) => { let n = 0, all = 0; for (let k = Math.floor(i * size); k < Math.min(pcm.length, (i + 1) * size); k++) { all += pcm[k] ** 2; n++; } return Math.sqrt(all / Math.max(1, n)); }), most = Math.max(...bars, 300);
  return bars.map((x) => Math.round((x / most) * 100));
}
