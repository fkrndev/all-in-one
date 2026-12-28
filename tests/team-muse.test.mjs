import test from 'node:test';
import assert from 'node:assert/strict';
import { team } from '../ui/team.js';

test('the server that is used decides who is asked, and each agent needs its own permission', async () => {
  const s = { id: 'claude:1', title: 'x', agents: new Map() }, asked = [], made = [];
  const crew = team({
    find: () => s, changed() {}, cancel() {},
    allow: async (_, other) => { asked.push(other.id); return other.id !== 'devin'; },
    create: async (_, agent) => { made.push(agent.id); return { id: `${agent.id}:h` }; },
    run: async () => ({ reply: 'blue', files: [] }),
  });
  const muse = await crew.answer({ caller: s.id, kind: 'muse', tool: 'ask', args: { question: 'Which color?' } });
  assert.match(muse.content[0].text, /Reply from Muse[^]*blue/);
  const devin = await crew.answer({ caller: s.id, kind: 'devin', tool: 'ask', args: { question: 'Which color?' } });
  assert.ok(devin.isError);
  assert.deepEqual([asked, made], [['muse', 'devin'], ['muse']]);
  s.id = 'muse:2';
  const claude = await crew.answer({ caller: s.id, kind: 'claude', tool: 'ask', args: { question: 'Which color?' } });
  assert.match(claude.content[0].text, /Reply from Claude[^]*blue/);
  assert.equal(asked.at(-1), 'claude');
  assert.equal(made.at(-1), 'claude');
});
