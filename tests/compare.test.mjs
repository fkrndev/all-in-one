import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { offered, moved } = await import('../ui/compare.js');

test('only agents that have named their models are offered', () => {
  const agents = { a: { id: 'a' }, b: { id: 'b' } };
  assert.deepEqual(offered(agents, { a: { model: [['x', 'X'], ['y', 'Y']] } }, (_, v) => v === 'y'), [{ agent: agents.a, models: [{ value: 'x', name: 'X', free: false }, { value: 'y', name: 'Y', free: true }] }]);
});
test('files named in the message are those of the copy', () => {
  const link = (uri) => ({ type: 'resource_link', name: 'f', uri });
  assert.deepEqual(moved([{ type: 'text', text: 'D:/my app/x' }, link('file:///D:/my%20app/src/a.js'), link('file:///d:/other/b.js'), link('file:///D:/my%20app2/c.js')], 'D:\\my app', 'D:\\my app.worktrees\\one'),
    [{ type: 'text', text: 'D:/my app/x' }, link('file:///D:/my%20app.worktrees/one/src/a.js'), link('file:///d:/other/b.js'), link('file:///D:/my%20app2/c.js')]);
});
