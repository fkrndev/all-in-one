import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
const { asksUser } = await import('../ui/alarm.js');

test('questions to the user are recognised', () => {
  for (const yes of ['Mau aku lanjutkan?', 'Done.\n\nWhich one do you want? **A** or B', 'Ok.\n\n**Should I deploy?**', 'Pilih mana?\n']) assert.ok(asksUser(yes), yes);
  for (const no of ['Selesai.', 'Why? Because it was slow.\n\nFixed now.', 'Use `a ? b : c` here.\n\n```js\nx ? 1 : 2\n```', '']) assert.ok(!asksUser(no), no);
});
