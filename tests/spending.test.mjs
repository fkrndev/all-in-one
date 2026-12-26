import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { cost, summary } = await import('../ui/spending.js');

test('prices are only given where they are known', () => {
  assert.equal(cost('claude', 'claude-opus-5-6', [1e6, 1e6, 0, 1e6]), 24.2);
  assert.equal(cost('claude', 'claude-opus-4-8-20260101', [1e6, 0, 0, 0]), 5);
  assert.equal(cost('claude', 'claude-new-9', [1, 1, 1, 1]), null);
  assert.equal(cost('codex', 'gpt-6', [1, 1, 1, 1]), null);
});
test('days, agents and models are added up', () => {
  const agents = [{ id: 'claude', name: 'Claude' }, { id: 'devin', name: 'Devin' }], row = (day, agent, model, n) => ({ day, agent, model, tokens: [n, 0, 0, n], answers: 1 });
  const s = summary({ today: 20448, days: [row(20448, 'devin', 'swe', 5), row(20447, 'devin', 'swe', 1), row(20440, 'devin', 'swe', 100), row(20448, 'claude', 'x', 2)] }, 3, agents);
  assert.deepEqual(s.series, [{ name: 'Claude', values: [0, 0, 4] }, { name: 'Devin', values: [0, 2, 10] }]);
  assert.deepEqual([s.today, s.total, s.answers, s.models.map((m) => m.model)], [14, 16, 3, ['swe', 'x']]);
  assert.equal(s.labels.at(-1), '26 Dec'); // 20448 days after 1970
});
