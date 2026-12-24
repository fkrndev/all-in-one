import test from 'node:test';
import assert from 'node:assert/strict';
import { marked, turnOf, wordsIn } from '../ui/search.js';

test('found words are marked, whatever their case, and symbols are only symbols', () => {
  assert.deepEqual(marked('Build the build (x)', wordsIn('build  (x)')), [['Build', true], [' the ', false], ['build', true], [' ', false], ['(x)', true]]);
  assert.deepEqual(marked('text', []), [['text', false]]);
});

test('a found message is traced to its latest turn, by who said it', async () => {
  const say = (kind, text) => ({ sessionUpdate: `${kind}_message_chunk`, content: { type: 'text', text } });
  const turns = [[], [say('user', 'fix it'), say('agent', 'done\nnow')], [say('user', 'done now?')], [say('user', 'fix it')]], find = (hit) => turnOf(3, async (n) => turns[n], hit);
  assert.deepEqual([await find({ user: true, exact: 'fix it' }), await find({ user: false, exact: 'done now' }), await find({ user: true, exact: 'done now' }), await find({ user: true, exact: 'gone' })], [3, 1, 2, null]);
});
