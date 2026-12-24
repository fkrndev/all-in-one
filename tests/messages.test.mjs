import test from 'node:test';
import assert from 'node:assert/strict';
import { titleOf, quoted, chapterStore } from '../ui/messages.js';
import { linkedFile } from '../ui/files.js';
import { parse, inline } from '../ui/render.js';
import { step, summarize } from '../ui/summary.js';

test('a chapter is named after the first line, without Markdown marks', () => {
  assert.equal(titleOf('\n## **Fix** the `login`\n\nmore'), 'Fix the login');
  assert.equal(titleOf('1. See [the docs](https://example.com/a)'), 'See the docs');
  assert.equal(titleOf('```\n```'), 'Message');
  assert.equal(titleOf('x'.repeat(80)).length, 60);
});

test('a quoted message says whose it is', () => {
  assert.equal(quoted('Claude', 'one\n\ntwo\n'), 'About this message from Claude:\n\n> one\n>\n> two');
  assert.match(quoted(null, 'x'), /^About my earlier message:/);
});

test('chapters stay in order, and go with their conversation', () => {
  const data = {}, c = chapterStore({ get: (k, d) => data[k] ?? d, set: (k, v) => { data[k] = v; } });
  c.add('a', { n: 3, k: 0, title: 'three' }); c.add('a', { n: 1, k: -1, title: 'one' }); c.add('a', { n: 3, k: 0, title: 'renamed' });
  assert.deepEqual(c.of('a').map((x) => x.title), ['one', 'renamed']);
  c.move('a', 'b'); assert.deepEqual([c.of('a').length, c.of('b').length], [0, 2]);
  c.keep('b', 2); assert.deepEqual(c.of('b').map((x) => x.title), ['one']);
  c.remove('b', { n: 1, k: -1 }); assert.deepEqual(data.chapters, {});
});

test('links to files are told apart from web addresses', () => {
  for (const [href, file] of [['src/app.js:12', 'src/app.js:12'], ['app.js:12', 'app.js:12'], ['./src/a%20b.js#L4-L9', 'src/a b.js:4'], ['file:///D:/x/y.txt', 'D:/x/y.txt'], ['/D:/x/y.txt', 'D:/x/y.txt'], ['D:\\x\\y.exe', 'D:\\x\\y.exe'], ['100%.txt', '100%.txt'],
    ['https://example.com/a.js', null], ['mailto:me@example.com', null], ['#top', null], ['', null]]) assert.equal(linkedFile(href), file, href);
  assert.deepEqual(inline('[a b](<D:/my files/a b.txt>)'), [{ kind: 'link', text: 'a b', url: 'D:/my files/a b.txt' }]);
});

test('quotes are blocks of their own', () => {
  assert.deepEqual(parse('before\n> one\n> - two\nafter'), [{ type: 'p', text: 'before' }, { type: 'quote', sub: [{ type: 'p', text: 'one' }, { type: 'ul', items: ['two'], first: 1 }] }, { type: 'p', text: 'after' }]);
});

test('a command is named by its description when it has one', () => {
  const run = { kind: 'execute', rawInput: { command: 'git push', description: 'Push to GitHub' } };
  assert.deepEqual(step(run), { text: 'Push to GitHub', detail: '' });
  assert.equal(summarize([run]), 'Push to GitHub');
  assert.equal(summarize([run, run]), 'Ran 2 commands');
});
