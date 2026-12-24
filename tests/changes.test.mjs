import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { __TAURI__: { core: {} } };
const { reviewText, checkText } = await import('../ui/changes.js');
const { diffLines } = await import('../ui/render.js');

test('komentar menyebut file, baris, dan kodenya', () => {
  const text = reviewText([{ path: 'a.js', line: 3, kind: 'add', code: '  let x;', text: 'ganti\nnamanya' }, { path: 'b.js', line: 1, kind: 'del', code: 'y', text: 'kembalikan' }]);
  assert.match(text, /1\. `a\.js` line 3: `let x;`\n   ganti\n   namanya\n2\. `b\.js` line 1 \(removed line\)/);
});

test('hasil pemeriksaan diringkas, yang gagal lebih dulu', () => {
  assert.equal(checkText([{ result: 'passed' }, { result: 'failed' }, { result: 'passed' }]), 'Checks: 1 failed, 2 passed');
  assert.equal(checkText([]), 'No checks');
});

test('nomor baris diff mengikuti file yang baru', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\ny\nc').map((l) => [l.kind, l.at]), [['same', 1], ['del', 2], ['add', 2], ['add', 3], ['same', 4]]);
});
