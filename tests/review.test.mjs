import test from 'node:test';
import assert from 'node:assert/strict';
const { anchor, fixText, numbered, parse, request } = await import('../ui/review.js');

test('the diff carries the line numbers of the new file', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `baris ${i + 1}`), next = [...lines]; next[19] = 'diganti'; next.splice(20, 0, 'baru');
  const text = numbered(lines.join('\r\n'), next.join('\n'));
  assert.match(text, /^ {5} - baris 20$/m);
  assert.match(text, /^ {3}20 \+ diganti$/m);
  assert.match(text, /^ {3}21 \+ baru$/m);
  assert.match(text, /^ {3}22 {3}baris 21$/m);
  assert.ok(!text.includes('baris 3\n'));
});

test('findings are read from the answer, whatever surrounds them', () => {
  const files = [{ path: 'src/a.js' }, { path: 'b.js' }];
  const [one, two] = parse('Sure.\n```json\n[{"file":".\\\\src\\\\a.js","line":"4","severity":"high","title":"Salah"},{"file":"a.js","severity":"aneh","title":"Lain","detail":"x"},{"detail":"tanpa judul"}]\n```\nDone.', files);
  assert.deepEqual([one.path, one.line, one.level, two.path, two.line, two.level], ['src/a.js', 4, 'high', 'src/a.js', null, 'medium']);
  assert.deepEqual(parse('[]', files), []);
  assert.equal(parse('Looks good to me.', files), null);
  assert.match(fixText([one, two], 'Claude'), /^Claude reviewed[^]*1\. `src\/a\.js` line 4: Salah\n2\. `src\/a\.js`: Lain\n {3}x$/);
});

test('a finding follows its line, and large files are only named', () => {
  assert.equal(anchor({ line: 2, code: 'b' }, ['a', 'x', 'y', 'b']), 4);
  assert.equal(anchor({ line: 2, code: 'b' }, ['a', 'b', 'b']), 2);
  assert.equal(anchor({ line: 2, code: 'hilang' }, ['a', 'x']), 2);
  assert.equal(anchor({ line: null }, ['a']), null);
  const text = request([{ path: 'a', kind: 'modified', text: 'diff a' }, { path: 'gambar.png', kind: 'new', text: null }, { path: 'besar', kind: 'modified', text: 'x'.repeat(90_000) }]);
  assert.ok(text.includes('=== a (modified)\ndiff a') && /Read them yourself:\n- gambar\.png \(new\)\n- besar/.test(text) && text.length < 5000);
});
