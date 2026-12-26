// Pure parts of the terminal and of the question card.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
globalThis.self = globalThis; globalThis.matchMedia ??= () => ({ addEventListener() {} });
const { links, matches } = await import('../ui/terminal.js');
const { fields, pages } = await import('../ui/questions.js');

test('web addresses are found without the punctuation around them', () => {
  assert.deepEqual(links('Local: http://localhost:3000/, see (https://a.example/x_(1)).').map((x) => x.url), ['http://localhost:3000/', 'https://a.example/x_(1)']);
  assert.deepEqual(links('at http://x.example:80'), [{ url: 'http://x.example:80', from: 3, to: 22 }]); assert.deepEqual(links('ftp://x and file:///c:/x'), []);
});
test('words are found in every line, whatever their case', () => {
  assert.deepEqual(matches(['Error: x', 'ok', 'an error, ERROR'], 'error'), [[0, 0], [2, 3], [2, 10]]); assert.deepEqual(matches(['a'], ''), []);
});
test('each question is one page, together with the words for Other', () => {
  const list = fields({ properties: { q0: { oneOf: [{ const: 'a', title: 'A' }] }, q0_other: { type: 'string' }, note: { type: 'string' }, x_other: { type: 'string' } } });
  assert.deepEqual(pages(list).map((p) => [p.field.name, p.own?.name ?? null]), [['q0', 'q0_other'], ['note', null], ['x_other', null]]);
});
