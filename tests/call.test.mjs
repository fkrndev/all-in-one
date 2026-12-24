import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { join, transcript } = await import('../ui/call.js');

test('sentences of one speaker are joined, and speakers stay apart', () => {
  const lines = [], say = (who, text, at) => join(lines, { who, text, at });
  say('others', 'Kita rilis Kamis.', 1000); say('others', 'Setuju?', 4000); say('me', 'Setuju.', 6000); say('others', 'Bagus.', 7000); say('others', 'Hal lain.', 60_000);
  assert.deepEqual(lines.map((x) => [x.who, x.text]), [['others', 'Kita rilis Kamis. Setuju?'], ['me', 'Setuju.'], ['others', 'Bagus.'], ['others', 'Hal lain.']]);
  assert.match(transcript(lines, 0), /^# Call on 19[67]\d-\d\d-\d\d at \d\d:\d\d\n[^]*\*\*Others\*\* \(\d\d:\d\d\): Kita rilis Kamis\. Setuju\?\n\n\*\*You\*\*/);
});
