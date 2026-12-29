import test from 'node:test';
import assert from 'node:assert/strict';
import { brief, groups, rate, size, usage } from '../ui/machine.js';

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
  assert.deepEqual(groups(list, { wanted: 'google', titles: new Map([['chrome.exe', 'Google Chrome']]) }).map((g) => g.name), ['Google Chrome']);
  assert.deepEqual(groups(list, { wanted: 'CHR' }).map((g) => g.name), ['chrome']);
  assert.deepEqual(groups(list, { wanted: '4' }).map((g) => g.name), ['System']);
});
test('agent trees, GUI and shared services are separate even with identical filenames', () => {
  const processes = [
    p(1, 'app.exe', 2, 100, true),
    { ...p(2, 'node.exe', 3, 120, true), agent: 'devin' },
    { ...p(3, 'node.exe', 1, 50, true), agent: 'codex' },
    { ...p(4, 'Codex.exe', 4, 200), gui: 'codex' },
    { ...p(5, 'node.exe', 2, 50), gui: 'codex' },
    p(6, 'claude.exe', 1, 75),
  ];
  const { app, shared, rows } = usage(processes);
  assert.deepEqual(app, { cpu: 6, memory: 270, count: 3 });
  assert.equal(shared.memory, 100);
  assert.equal(rows.devin.local.memory, 120);
  assert.equal(rows.codex.local.memory, 50);
  assert.deepEqual(rows.codex.desktop, { cpu: 6, memory: 250, count: 2 });
  assert.equal(rows.claude.desktop.count, 0);
  assert.equal(groups(processes, { only: true, wanted: 'devin' })[0].list[0].id, 2);
  assert.equal(groups(processes, { only: true, wanted: 'node' }).length, 2);
});

test('numbers are short', () => {
  assert.equal(size(0), '0 B');
  assert.equal(size(1536), '1.5 KB');
  assert.equal(size(200 * 1024 ** 2), '200 MB');
  assert.equal(rate(1024 ** 2), '1.0 MB/s');
  assert.deepEqual(brief({ cpu: { percent: 29.4 }, memory: { percent: 76 }, disks: [{ percent: 3 }, { percent: 17 }], networks: [] }), ['CPU 29%', 'Memory 76%', 'Disk 17%', 'Network 0%']);
});
