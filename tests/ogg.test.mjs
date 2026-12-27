import test from 'node:test';
import assert from 'node:assert/strict';
import { ogg, waveform } from '../ui/ogg.js';

test('pages have the form of an Ogg file', () => {
  const file = Buffer.from(ogg(Array.from({ length: 120 }, (_, i) => new Uint8Array(i === 3 ? 600 : 60).fill(i)), 120 * 320 - 200)), starts = [];
  for (let at = 0; at < file.length;) { assert.equal(file.toString('latin1', at, at + 4), 'OggS'); starts.push(at); const n = file[at + 26]; at += 27 + n + file.subarray(at + 27, at + 27 + n).reduce((a, b) => a + b, 0); }
  assert.equal(starts.length, 5);
  assert.deepEqual([file[starts[0] + 5], file[starts[2] + 5], file[starts[4] + 5]], [2, 0, 4]);
  assert.equal(file.toString('latin1', 28, 36), 'OpusHead');
  assert.equal(Number(file.readBigUInt64LE(starts[4] + 6)), (120 * 320 - 200) * 3 + 312);
});
test('the bars follow the loudness', () => {
  const pcm = new Int16Array(64000); pcm.fill(8000, 0, 32000);
  const bars = waveform(pcm);
  assert.deepEqual([bars.length, bars[0], bars[63]], [64, 100, 0]);
  assert.equal(waveform(new Int16Array(0)).length, 64);
});
