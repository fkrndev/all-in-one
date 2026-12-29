/** Sound from the app, pieces of 16 kHz PCM, as a track the recognizer can listen to. */
async function streamAudio(begin) {
  const c = new AudioContext({ sampleRate: 16000 }), out = c.createMediaStreamDestination();
  await c.resume();
  begin(out.stream);
  const reader = (await fetch('sound')).body.getReader();
  let at = 0, rest = new Uint8Array(0);
  for (;;) {
    const { value, done } = await reader.read();
    if (done || over) return;
    const all = new Uint8Array(rest.length + value.length);
    all.set(rest); all.set(value, rest.length);
    const n = all.length >> 1;
    rest = all.slice(n * 2);
    if (!n) continue;
    const pcm = new DataView(all.buffer), buffer = c.createBuffer(1, n, 16000), data = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) data[i] = pcm.getInt16(i * 2, true) / 32768;
    const node = c.createBufferSource();
    node.buffer = buffer;
    node.connect(out);
    // When it falls too far behind, skipping is better than staying late.
    if (at > c.currentTime + 3) at = c.currentTime + 0.15;
    at = Math.max(at, c.currentTime + 0.15);
    node.start(at);
    at += buffer.duration;
  }
}
