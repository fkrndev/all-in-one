import test from 'node:test';
import assert from 'node:assert/strict';
import { fromOutline, slides, toOutline } from '../ui/outline.js';

const plain = (x) => [x.topic, ...(x.children.length ? [x.children.map(plain)] : [])];
test('an indented list becomes a map, and back', () => {
  assert.deepEqual(plain(fromOutline('- A\n  - a1\n    - deep\n  - a2\n- **B**\n', 'T')), ['T', [['A', [['a1', [['deep']]], ['a2']]], ['B']]]);
  assert.deepEqual(plain(fromOutline('Middle\n\tA\n\t\ta1\n\tB', 'T')), ['Middle', [['A', [['a1']]], ['B']]]);
  assert.deepEqual(plain(fromOutline('# T\n## A\n- a1\n  - a2\n## B\n1. b1', 'x')), ['T', [['A', [['a1', [['a2']]]]], ['B', [['b1']]]]]);
  assert.equal(toOutline(fromOutline('A\n  b', 'T')), '- A\n  - b');
});
test('every branch with something below gets a screen', () => {
  const all = slides(fromOutline('A\n  a1\n    x\n      y\n  a2\nB\nC\n  c1', 'T'));
  assert.deepEqual(all.map((x) => [x.topic, x.way.join('/'), x.parts.map((p) => p.topic).join()]), [['T', '', 'A,B,C'], ['A', 'T', 'a1,a2'], ['a1', 'T/A', 'x'], ['C', 'T', 'c1']]);
  assert.deepEqual([all[2].color, all[3].color, all[1].parts[0].below], [0, 2, ['x']]);
  assert.equal(slides(fromOutline('', 'Only')).length, 1);
});
