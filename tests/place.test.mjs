import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { inward, mapped, outward, placeKey, placeOf, remedy } = await import('../ui/place.js');
const wsl = '\\\\wsl.localhost\\Ubuntu\\home\\me\\app', ssh = '\\\\ssh\\me@server\\srv\\app';

test('folders elsewhere are recognized and their paths translated both ways', () => {
  assert.deepEqual([placeOf(wsl).name, placeOf(ssh).kind, placeOf('D:\\x'), placeOf('\\\\server\\share'), placeOf(null)], ['Ubuntu', 'ssh', null, null, null]);
  assert.deepEqual([placeKey(wsl), placeKey(ssh), placeKey('D:\\x')], ['wsl/Ubuntu', 'ssh/me@server', '']);
  assert.equal(outward(wsl, '/home/me/app/a b.js'), `${wsl}\\a b.js`);
  assert.equal(outward('D:\\x', '/home'), '/home');
  assert.equal(inward(ssh, `${ssh}\\src\\a.js`), '/srv/app/src/a.js');
  assert.equal(inward(wsl, 'D:\\photo\\a.png'), '/mnt/d/photo/a.png');
  assert.throws(() => inward(ssh, 'D:\\photo\\a.png'), /me@server cannot read it/);
});

test('updates from an agent there name files as the app knows them', () => {
  const u = { sessionUpdate: 'tool_call', content: [{ type: 'diff', path: '/home/me/app/a.js', newText: 'x' }, { type: 'content' }], locations: [{ path: '/etc/x', line: 2 }] }, m = mapped(wsl, u);
  assert.deepEqual([m.content[0].path, m.content[0].newText, m.locations[0]], [`${wsl}\\a.js`, 'x', { path: '\\\\wsl.localhost\\Ubuntu\\etc\\x', line: 2 }]);
  assert.equal(mapped('D:\\x', u), u);
});

test('errors from there come with a way out', () => {
  assert.equal(remedy('Claude Code is not installed on Ubuntu. Install it', wsl).agent, 'claude');
  assert.deepEqual(remedy('This computer does not know server yet. Connect', ssh), { terminal: true });
  assert.equal(remedy('Claude Code is not installed on Ubuntu.', 'D:\\x'), null);
});
