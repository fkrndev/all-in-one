import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agents, agentsOf, outOfQuota } from '../ui/agents.js';

test('hanya kuota habis yang menawarkan pindah agent', () => {
  for (const text of ['Quota exhausted.', 'Your daily usage quota has been exhausted.', "You've hit your session limit · resets 3pm", 'Subscription limit reached', 'Purchase on-demand usage or turn on auto-reload']) assert.ok(outOfQuota(text), text);
  for (const text of ['Rate limited, retrying', 'Not logged in', 'Connection reset', 'The token limit was reached', 'File size limit']) assert.ok(!outOfQuota(text), text);
});

test('sesi gabungan dikenali sebagai milik kedua agent', () => {
  assert.deepEqual(agentsOf({ id: 'claude:1' }), [agents.claude]);
  assert.deepEqual(agentsOf({ id: 'x', link: { parts: { claude: 'claude:1', devin: 'x' } } }), [agents.devin, agents.claude]);
});
