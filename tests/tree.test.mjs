import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { rows } = await import('../ui/tree.js');

test('the tree shows only what is open', () => {
  const read = new Map([['d:\\p', [{ name: 'src', folder: true }, { name: 'a.md', folder: false }]], ['d:\\p\\src', [{ name: 'Lib', folder: true }, { name: 'x.js', folder: false }]]]), show = (...open) => rows('D:\\p', read, new Set(open)).map((x) => `${x.depth}${x.path.slice(5)}`);
  assert.deepEqual(show(), ['0src', '0a.md']);
  assert.deepEqual(show('d:\\p\\src'), ['0src', '1src\\Lib', '1src\\x.js', '0a.md']);
  assert.deepEqual(show('d:\\p\\src', 'd:\\p\\src\\lib'), ['0src', '1src\\Lib', '1src\\x.js', '0a.md'], 'a folder that was not read yet is empty');
});
