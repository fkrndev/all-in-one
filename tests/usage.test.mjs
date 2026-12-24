import test from 'node:test';
import assert from 'node:assert/strict';
import { isReport, totals } from '../ui/usage.js';

test('usage adds up every turn', () => {
  const turn = (input, output, tokenCostUsd) => ({ tokenCostUsd, responseDimensions: [{ uid: 'input_tokens', kind: { value: input } }, { uid: 'output_tokens', kind: { value: output } }, { uid: 'model', kind: { value: 'x' } }] });
  assert.deepEqual(totals([turn(10, 2, 0), turn(5, 1, 0.5)]), { turns: 2, input: 15, cached: 0, output: 3, cost: 0.5 });
});

test('reports are told apart from the conversation', () => {
  const says = (text, _meta) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, _meta });
  assert.ok(isReport(says('x', { 'cognition.ai/contextUsage': {} })) && isReport({ sessionUpdate: 'user_message_chunk', content: { text: '/context' } }));
  assert.ok(!isReport(says('About /context')) && !isReport({ sessionUpdate: 'user_message_chunk', content: { text: 'explain /context' } }));
});

test('the marker shows how much of a limit period has passed', async () => {
  const { elapsedShare } = await import('../ui/usage.js'), now = 1e12, h = 3600_000;
  assert.equal(elapsedShare({ kind: 'five_hour', resets: now + 2.5 * h }, now), 50);
  assert.equal(elapsedShare({ kind: 'weekly_all', resets: now + 42 * h }, now), 75);
  assert.equal(elapsedShare({ kind: 'other', resets: now + h }, now), null);
  assert.equal(elapsedShare({ kind: 'session', resets: null }, now), null);
});
