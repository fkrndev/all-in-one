import test from 'node:test';
import assert from 'node:assert/strict';
import { moved, reworded } from '../ui/queue.js';

test('a queued message moves to its new place, and never gets lost', () => {
  assert.deepEqual(moved(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(moved(['a', 'b', 'c'], 'a', 1), ['b', 'a', 'c']);
  assert.deepEqual(moved(['a', 'b', 'c'], 'a', 9), ['b', 'c', 'a']);
  assert.deepEqual(moved(['a', 'b'], 'a', -1), ['a', 'b']);
  assert.deepEqual(moved(['a', 'b'], 'sent already', 0), ['a', 'b']);
});

test('changing the words of a message keeps its pictures', () => {
  const picture = { type: 'image', data: 'x' };
  assert.deepEqual(reworded({ text: 'a', images: [1], blocks: [{ type: 'text', text: 'a' }, picture] }, 'b'), { text: 'b', images: [1], blocks: [{ type: 'text', text: 'b' }, picture] });
  assert.deepEqual(reworded({ text: 'a', blocks: [{ type: 'text', text: 'a' }] }, '').blocks, []);
});
