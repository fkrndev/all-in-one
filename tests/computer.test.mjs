import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { appName, computer, findApp } = await import('../ui/computer.js');

test('applications are found by name', () => {
  const list = ['Notepad++', 'Notepad', 'Sticky Notes', 'Paint 3D'].map((name) => ({ name, id: name }));
  assert.deepEqual([findApp(list, 'notepad').name, findApp(list, 'paint').name, findApp(list, 'notes').name, findApp(list, 'word'), findApp(list, ' ')], ['Notepad', 'Paint 3D', 'Sticky Notes', null, null]);
  assert.equal(appName('Excel.EXE'), 'Excel');
});

test('each application asks once per session, also in Bypass mode, and refused ones never ask', async () => {
  const asked = [], done = [], a = { id: 'a', options: [{ id: 'mode', currentValue: 'bypass' }] }, b = { id: 'b' };
  let yes = true;
  const apps = { 1: { app: 'notepad.exe', title: 'Secret plan' }, 2: { app: 'cmd.exe', title: 'x', refusal: 'Terminals cannot be used this way.' } };
  const x = computer({ find: (id) => ({ a, b })[id], using() {}, approve: async (s, app) => { asked.push(`${s.id} ${app}`); return yes; }, invoke: async (name, p) => (name === 'computer_about' ? apps[p.window] : p.tool === 'windows' ? Object.entries(apps).map(([id, w]) => ({ id, ...w })) : (done.push(p.tool), { content: [] })) });
  const call = async (caller, tool, args) => { const r = await x.answer({ caller, tool, args }); return `${r.isError ? '!' : ''}${r.content[0]?.text ?? ''}`; };
  assert.ok(!(await call('a', 'windows')).includes('Secret plan'));
  await call('a', 'read', { window: 1 }); await call('a', 'click', { window: 1, ref: 'e1' });
  assert.deepEqual([asked, done], [['a notepad'], ['read', 'click']]);
  assert.match(await call('a', 'windows'), /Secret plan/);
  yes = false;
  assert.match(await call('b', 'read', { window: 1 }), /^!The user did not allow/);
  assert.match(await call('a', 'read', { window: 2 }), /^!Terminals/);
  assert.match(await call('a', 'read', { window: 'x' }), /^!Give the id/);
  assert.deepEqual([asked.length, done.length], [2, 2]);
});
