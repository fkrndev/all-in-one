import test from 'node:test';
import assert from 'node:assert/strict';
import { measured, roomOf } from '../ui/room.js';

test('the window belongs to the model, what is used to the conversation', () => {
  let known = measured({}, { agent: 'claude', model: 'sonnet', id: 'a', used: 5000, size: 200000 });
  assert.deepEqual(roomOf(known, { agent: 'claude', model: 'sonnet', id: 'b' }), { window: 200000, used: 0 });
  assert.deepEqual(roomOf(known, { agent: 'claude', model: 'haiku', id: 'a' }), { window: null, used: 5000 });
  known = measured(known, { agent: 'claude', model: 'sonnet', id: 'a', used: 0, size: 0 });
  assert.deepEqual(roomOf(known, { agent: 'claude', model: 'sonnet', id: 'a' }), { window: 200000, used: 0 });
  for (let i = 0; i < 250; i++) known = measured(known, { agent: 'codex', model: 'x', id: `s${i}`, used: 1, size: 1 });
  assert.equal(Object.keys(known.filled).length, 200);
});
