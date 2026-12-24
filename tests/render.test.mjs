import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, parse, inline } from '../ui/render.js';

const show = (d) => d.map((l) => ({ same: ' ', add: '+', del: '-', gap: '~' })[l.kind] + l.text).join('\n');

test('diff shows only changed lines with context', () => {
  const before = ['1', '2', '3', '4', '5', '6', 'old', '7', '8'].join('\n');
  assert.equal(show(diffLines(before, before.replace('old', 'new'), 1)), '~⋯ 5 unchanged lines\n 6\n-old\n+new\n 7\n~⋯ 1 unchanged line');
});

test('diff keeps unchanged lines between two changes', () => {
  assert.equal(show(diffLines('a\nb\nc\n', 'x\nb\ny\n')), '-a\n+x\n b\n-c\n+y');
});

test('diff handles new, emptied and identical files', () => {
  assert.equal(show(diffLines(undefined, 'a\nb\n')), '+a\n+b');
  assert.equal(show(diffLines('a\n', '')), '-a');
  assert.equal(show(diffLines('a\r\nb', 'a\nb')), '~⋯ 2 unchanged lines');
});

test('diff rebuilds both sides', () => {
  const pick = () => Array.from({ length: 30 }, () => 'abcd'[Math.floor(Math.random() * 4)]);
  for (let n = 0; n < 200; n++) {
    const a = pick(), b = pick(), d = diffLines(a.join('\n'), b.join('\n'), 99);
    if (a.join() === b.join()) continue;
    assert.deepEqual(d.filter((l) => l.kind !== 'add').map((l) => l.text), a);
    assert.deepEqual(d.filter((l) => l.kind !== 'del').map((l) => l.text), b);
  }
});

test('markdown blocks', () => {
  const blocks = parse('# Judul\nteks\nlanjut\n\n- a\n- b\n  sambung\n\n3. x\n4. y\n\n```js\n# bukan judul\n```\n| k | v |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(blocks, [
    { type: 'heading', text: 'Judul' },
    { type: 'p', text: 'teks\nlanjut' },
    { type: 'ul', items: ['a', 'b\nsambung'], first: 1 },
    { type: 'ol', items: ['x', 'y'], first: 3 },
    { type: 'code', text: '# bukan judul', lang: 'js' },
    { type: 'table', head: ['k', 'v'], rows: [['1', '2']] },
  ]);
});

test('half-streamed markdown always terminates', () => {
  const full = '- a\n```js\nx\n```\n| a | b |\n|--|--|\n| 1 |\n1. z\n- q\n**te';
  for (let n = 0; n <= full.length; n++) parse(full.slice(0, n)).flatMap((b) => inline(b.text ?? ''));
});

test('inline marks', () => {
  assert.deepEqual(inline('a `b*c*` **d** 2*3*4 [t](u)').map((s) => s.kind), ['text', 'code', 'text', 'strong', 'text', 'link']);
});

test('lists inside lists keep their own markers', () => {
  const [list] = parse('1. Satu\n2. Dua:\n   - a\n   - b\n     lanjutan b\n3. Tiga');
  assert.deepEqual([list.type, list.items[0], list.items[2], list.items[1].text], ['ol', 'Satu', 'Tiga', 'Dua:']);
  assert.deepEqual(list.items[1].sub.map((b) => [b.type, b.items]), [['ul', ['a', 'b\nlanjutan b']]]);
  assert.deepEqual(parse('- a\n  lanjutan\n- b')[0].items, ['a\nlanjutan', 'b']);
});
