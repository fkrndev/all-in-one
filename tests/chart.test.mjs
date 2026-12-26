import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { chartOf, drawingOf, ticks, amount } = await import('../ui/chart.js');

const good = { kind: 'column', title: ' Runs ', labels: ['Mon', 'Tue'], series: [{ name: 'Time', values: [3, null] }] };
test('charts are checked before the user sees them', () => {
  assert.deepEqual(chartOf(good), { kind: 'column', title: 'Runs', labels: ['Mon', 'Tue'], series: [{ name: 'Time', values: [3, null] }], unit: '', stacked: false, target: null });
  for (const [more, why] of [[{ kind: 'pie' }, /kind must/], [{ labels: [] }, /labels/], [{ series: [] }, /series/], [{ series: Array(9).fill(good.series[0]) }, /Other/], [{ series: [{ name: 'a', values: [1] }] }, /one value for each/], [{ series: [{ name: 'a', values: [1, 'x'] }] }, /not a number/], [{ stacked: true, series: [{ name: 'a', values: [1, -1] }, { name: 'b', values: [1, 1] }] }, /below zero/]]) assert.match(chartOf({ ...good, ...more }), why);
  assert.match(drawingOf({ html: ' ' }), /Give the html/);
});
test('axes have round numbers around all values', () => {
  assert.deepEqual(ticks(0, 97), [0, 25, 50, 75, 100]);
  assert.deepEqual(ticks(0, 3), [0, 1, 2, 3]);
  assert.deepEqual(ticks(-20, 30), [-20, 0, 20, 40]);
  for (const [a, b] of [[0, 0], [0.001, 0.0042], [981, 1022], [-5, -1]]) { const t = ticks(a, b); assert.ok(t[0] <= a && t.at(-1) >= b && t.length < 9, `${a} ${b}: ${t}`); }
  assert.deepEqual([amount(1234), amount(12345), amount(2.345)], ['1,234', '12.3K', '2.35']);
});
