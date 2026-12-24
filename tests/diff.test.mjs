import test from 'node:test';
import assert from 'node:assert/strict';
import { cut, inner, sections } from '../ui/diff.js';
import { diffLines } from '../ui/render.js';

const rows = (a, b) => diffLines(a, b, Infinity);

test('unchanged stretches fold, with the function they lead to', () => {
  const a = ['use x;', 'impl Sessions {', ...Array.from({ length: 20 }, (_, i) => `    baris ${i}`), '    akhir', '}'].join('\n'), s = sections(rows(a, a.replace('akhir', 'AKHIR')));
  assert.deepEqual(s.map((x) => (x.fold ? [x.fold.length, x.about] : x.rows.length)), [[19, 'impl Sessions {'], 6]);
  assert.deepEqual(sections(rows('a\nb\nc\nd\ne', 'a\nb\nc\nd\nE')).map((x) => x.rows.length), [1, 5]);
  assert.equal(sections(rows('a', 'a'))[0].rows.length, 1);
});

test('the changed part inside a line', () => {
  const r = rows('let a = 1;\nsama', 'let a = 10;\nsama'), marks = inner(r);
  assert.deepEqual([marks.get(r[0]), marks.get(r[1])], [[9, 9], [9, 10]]);
  const other = rows('abc', 'xyz');
  assert.equal(inner(other).size, 0);
  assert.equal(inner(rows('a1\na2', 'a1x')).size, 0);
});

test('colors are split at the mark without losing text', () => {
  assert.deepEqual(cut([['key', 'let'], ['', ' a = '], ['num', '10'], ['', ';']], [2, 9]), [[['key', 'le']], [['key', 't'], ['', ' a = '], ['num', '1']], [['num', '0'], ['', ';']]]);
});
