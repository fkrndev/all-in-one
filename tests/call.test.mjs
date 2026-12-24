import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { join, transcript } = await import('../ui/call.js');

test('sentences of one speaker are joined, and speakers stay apart', () => {
  const lines = [], say = (who, text, at) => join(lines, { who, text, at });
  say('others', 'We release Thursday.', 1000); say('others', 'Agreed?', 4000); say('me', 'Agreed.', 6000); say('others', 'Good.', 7000); say('others', 'Page other.', 60_000);
  assert.deepEqual(lines.map((x) => [x.who, x.text]), [['others', 'We release Thursday. Agreed?'], ['me', 'Agreed.'], ['others', 'Good.'], ['others', 'Page other.']]);
  assert.match(transcript(lines, 0), /^# Call on 19[67]\d-\d\d-\d\d at \d\d:\d\d\n[^]*\*\*Others\*\* \(\d\d:\d\d\): We release Thursday\. Agreed\?\n\n\*\*You\*\*/);
});
