import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, counts, step, activity, elapsed, parseConnectors, parseSkills, parseAccount, parseModels } from '../ui/summary.js';

const run = (command) => ({ kind: 'execute', title: 'Ran x', rawInput: { command } });
const edit = (path, oldText, newText) => ({ kind: 'edit', title: 'Edit file', content: [{ type: 'diff', path, oldText, newText }] });
const read = (path) => ({ kind: 'read', title: 'Read file', locations: [{ path }] });

test('summaries read like a sentence', () => {
  assert.equal(summarize([edit('D:\\p\\instruction.md', undefined, 'a\n'), run('ls')]), 'Created instruction.md, ran a command');
  assert.equal(summarize([read('a/x.js'), read('a/y.js'), run('a'), run('b'), edit('x', 'a', 'b')]), 'Read 2 files, ran 2 commands, edited x');
  assert.equal(summarize([read('x'), read('x')]), 'Read x');
  assert.equal(summarize([edit('src/main.rs', 'a', 'b'), edit('src/workspace.rs', 'a', 'b'), edit('src/main.rs', 'b', 'c')]), 'Edited main.rs and workspace.rs');
  assert.equal(summarize([edit('a', 'x', 'y'), edit('b', 'x', 'y'), edit('c', 'x', 'y'), edit('d', undefined, 'y'), edit('e', undefined, 'y')]), 'Edited 3 files, created d and e');
  assert.equal(summarize([{ kind: 'other', title: 'Updated todos' }]), 'Updated todos');
  assert.equal(summarize([{ kind: 'edit' }]), 'Edited a file');
});

test('counts, steps and activity', () => {
  assert.deepEqual(counts([edit('a', 'x\ny\n', 'x\nz\nw\n'), run('a')]), { added: 2, removed: 1 });
  assert.deepEqual(step(run('npm test')), { text: 'Ran', detail: 'npm test' });
  assert.deepEqual(step(read('a/b.js')), { text: 'Read', detail: 'b.js' });
  assert.equal(activity(edit('s\\artifactd.c', undefined, 'x')), 'Writing artifactd.c');
  assert.equal(activity(run('make all\nx')), 'Running make all');
});

test('elapsed', () => assert.deepEqual([900, 170_000, 3_720_000].map(elapsed), ['0s', '2m 50s', '1h 2m']));

test('devin list output', () => {
  assert.deepEqual(parseConnectors('Configured MCP servers\n\n  • example_server\n    Command: cmd.exe /c x\n    Source: y\n\n  ✗ chrome-devtools  (disabled)\n    Command: npx z\n'), [
    { name: 'example_server', enabled: true, detail: 'cmd.exe /c x' }, { name: 'chrome-devtools', enabled: false, detail: 'npx z' }]);
  assert.deepEqual(parseSkills('Skills  2 available\n\n  /pdf                        user, model  Use this\n  /a-b  user, model  Two words\n\nErrors:\n  C:\\x: bad'), [{ name: 'pdf', detail: 'Use this' }, { name: 'a-b', detail: 'Two words' }]);
  assert.deepEqual(parseAccount('User:\n  Name:              A B\n  Email:             a@b\n\nAccount:\n  Tier:              Devin Pro'), { name: 'A B', email: 'a@b', plan: 'Pro' });
});

test('model prices', () => {
  const m = parseModels('SWE-2.1 (swe-2.1)\n  aliases: swe\n  swe-2-1-max   SWE-2.1 Max   [262K context, Free]\n  adaptive  Adaptive  [$0.5 / 1M Input · $0.1 / 1M Cached input · $2 / 1M Output]\n  x  X  [1M context]\n');
  assert.deepEqual([...m], [['swe-2-1-max', { free: true, price: 'Free' }], ['adaptive', { free: false, price: '$0.5 in · $2 out' }]]);
});
