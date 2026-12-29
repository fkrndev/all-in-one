import test from 'node:test';
import assert from 'node:assert/strict';
import { filesIn, heed, label, mapTool, saved } from '../ui/saving.js';

const answer = (text) => ({ content: [{ type: 'content', content: { type: 'text', text } }] });
test('only the code map counts, whoever used it', () => {
  assert.deepEqual(['Calling search_graph from code-map', 'Used trace_path from code-map', 'Used click from preview', 'Ran echo Used x from code-map'].map(mapTool), ['search_graph', 'trace_path', null, null]);
});
test('files are found in both kinds of answers', () => {
  assert.deepEqual(filesIn('{"file":"src/a.rs"},{"file":"src/a.rs"},{"file":"main.py"}'), ['src/a.rs', 'main.py']);
  assert.deepEqual(filesIn('qn file\n  x.y.z src/run/handle.rs 10-20\n  C:/Users/x tokio/lib.rs'), ['src/run/handle.rs', 'tokio/lib.rs']);
});
test('the estimate compares answers with the files, each once', () => {
  const uses = new Map(), sizes = new Map([['src/a.rs', 4000], ['big.rs', 900_000]]), text = `"file":"src/a.rs"${' '.repeat(983)}`;
  assert.equal(label(saved(uses, sizes)).action, 'On · not used');
  heed(uses, { toolCallId: '1', title: 'Used search_graph from code-map', status: 'pending' });
  assert.ok(heed(uses, { toolCallId: '1', status: 'completed', ...answer(text) }) && !heed(uses, { toolCallId: '1', status: 'completed', ...answer(text) }));
  assert.ok(!heed(uses, { toolCallId: '9', title: 'Read x', status: 'completed', ...answer('src/z.rs') }));
  assert.deepEqual(saved(uses, sizes), { times: 1, percent: 75, tokens: 750 });
  heed(uses, { toolCallId: '2', title: 'Used search_graph from code-map', status: 'completed', ...answer(text) });
  assert.equal(label(saved(uses, sizes)).action, '≈ 50% saved');
  assert.equal(saved(uses, new Map()).percent, null);
  heed(uses, { toolCallId: '3', title: 'Used search_graph from code-map', status: 'completed', ...answer('x'.repeat(9000)) });
  assert.equal(saved(uses, sizes).percent, 0);
});
