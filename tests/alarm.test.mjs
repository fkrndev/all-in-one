import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
const { asksUser } = await import('../ui/alarm.js');

test('questions to the user are recognised', () => {
  for (const yes of ['Want i continue?', 'Done.\n\nWhich one do you want? **A** or B', 'Ok.\n\n**Should I deploy?**', 'Choose which?\n']) assert.ok(asksUser(yes), yes);
  for (const no of ['Finished.', 'Why? Because it was slow.\n\nFixed now.', 'Use `a ? b : c` here.\n\n```js\nx ? 1 : 2\n```', '']) assert.ok(!asksUser(no), no);
});
