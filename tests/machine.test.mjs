import test from 'node:test';
import assert from 'node:assert/strict';
import { brief, groups, rate, size } from '../ui/machine.js';

const p = (id, name, cpu, memory, own = false) => ({ id, name, cpu, memory, disk: 0, gpu: 0, own, started: String(id) });
const list = [p(1, 'chrome.exe', 2, 300), p(2, 'Chrome.exe', 5, 100), p(3, 'node.exe', 1, 900, true), p(4, 'System', 0, 1)];

test('the same program is one group with its sum', () => {
  const [first, second] = groups(list, { by: 'memory' });
  assert.deepEqual([first.name, first.memory, second.name, second.memory, second.cpu], ['node', 900, 'chrome', 400, 7]);
  assert.deepEqual(second.list.map((x) => x.id), [1, 2]);
});
test('sorted by another column, the other way, and by name', () => {
  assert.deepEqual(groups(list, { by: 'cpu' }).map((g) => g.name), ['chrome', 'node', 'System']);
  assert.deepEqual(groups(list, { by: 'cpu', down: false }).map((g) => g.name), ['System', 'node', 'chrome']);
  assert.deepEqual(groups(list, { by: 'name', down: false }).map((g) => g.name), ['chrome', 'node', 'System']);
});
test('only this app, or what is searched', () => {
  assert.deepEqual(groups(list, { only: true }).map((g) => g.name), ['node']);
  assert.deepEqual(groups(list, { wanted: 'CHR' }).map((g) => g.name), ['chrome']);
  assert.deepEqual(groups(list, { wanted: '4' }).map((g) => g.name), ['System']);
});
test('numbers are short', () => {
  assert.equal(size(0), '0 B');
  assert.equal(size(1536), '1.5 KB');
  assert.equal(size(200 * 1024 ** 2), '200 MB');
  assert.equal(rate(1024 ** 2), '1.0 MB/s');
  assert.deepEqual(brief({ cpu: { percent: 29.4 }, memory: { percent: 76 }, disks: [{ percent: 3 }, { percent: 17 }], networks: [] }), ['CPU 29%', 'Memory 76%', 'Disk 17%', 'Network 0%']);
});
