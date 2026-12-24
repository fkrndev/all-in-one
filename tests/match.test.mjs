import test from 'node:test';
import assert from 'node:assert/strict';
import { trigger, rank, mention, mentions, fileUri, isOwnTool } from '../ui/match.js';

test('trigger follows the caret', () => {
  assert.deepEqual(trigger('/com', 4), { kind: 'command', query: 'com', from: 0, to: 4 });
  assert.equal(trigger('/ask why', 8), null);
  assert.equal(trigger('a /com', 6), null);
  assert.deepEqual(trigger('see @src/a and', 10), { kind: 'file', query: 'src/a', from: 4, to: 10 });
  assert.deepEqual(trigger('@"my fi', 7), { kind: 'file', query: 'my fi', from: 0, to: 7 });
  assert.equal(trigger('me@mail', 7), null);
});

test('rank prefers file names over folders', () => {
  const files = ['app/x/readme.md', 'ui/app.js', 'ui/my-app.js', 'a/p/p.txt', 'zzz'];
  assert.deepEqual(rank(files, 'app'), ['ui/app.js', 'ui/my-app.js', 'app/x/readme.md', 'a/p/p.txt']);
  assert.deepEqual(rank(files, 'ui\\app'), ['ui/app.js', 'ui/my-app.js']);
  assert.equal(rank(files, '').length, 5);
});

test('mentions only finds real files, with or without punctuation', () => {
  const files = ['a.js', 'my file.txt', 'dir/b.c'];
  assert.deepEqual(mentions(`check @a.js, ${mention('my file.txt')} (and) @dir/b.c. x@a.js @never`, files), files);
});

test('fileUri escapes special characters', () => {
  assert.equal(fileUri('D:\\a b\\c#1.txt'), 'file:///D:/a%20b/c%231.txt');
});

test('only harmless built-in tools pass without permission', () => {
  const ok = { 'code-map': ['search_graph'], preview: ['click'] };
  assert.ok(isOwnTool('Calling search_graph from code-map', 'other', ok) && isOwnTool('Calling click from preview', undefined, ok));
  for (const [title, kind] of [['Calling delete_project from code-map'], ['Calling search_graph from code-map from evil'], ['Calling search_graph from other'], ['Ran Calling search_graph from code-map'], ['Calling search_graph from code-map\nrm -rf'], ['Calling search_graph from code-map', 'execute'], ['Calling click from code-map'], ['Calling x from constructor'], [undefined]]) assert.ok(!isOwnTool(title, kind, ok), title);
});
