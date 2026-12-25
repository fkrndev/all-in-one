import test from 'node:test';
import assert from 'node:assert/strict';
import { outcome, updater } from '../ui/updates.js';

test('says what an update did', () => {
  assert.deepEqual(outcome('1.0', '1.1', 'x'), { phase: 'done', text: 'Updated from 1.0 to 1.1.' });
  assert.equal(outcome('1.0', '1.0', 'Claude Code is up to date (1.0)').phase, 'same');
  assert.equal(outcome('1.0', '1.0', '✓ Installed devin v1.0').phase, 'same');
  assert.equal(outcome('1.0', '1.0', '').phase, 'same');
  assert.deepEqual(outcome('1.0', '1.0', 'Managed by a package manager.\nRun: winget upgrade it'), { phase: 'failed', text: 'Still version 1.0. Run: winget upgrade it' });
  assert.equal(outcome('1.0', null, '').phase, 'failed');
});

const devin = { id: 'devin', name: 'Devin' }, claude = { id: 'claude', name: 'Claude' };
function make(over = {}) {
  const log = [], versions = ['1.0', '1.1'];
  const it = updater({ install: async () => { log.push('install'); return ''; }, read: async () => versions.shift(), busy: () => false, idle: async () => { log.push('idle'); }, changed: async (agent, v) => { log.push(`changed ${v}`); }, ...over });
  return { it, log };
}
test('Devin waits until it is not working, Claude does not', async () => {
  for (const [agent, first] of [[devin, 'waiting'], [claude, 'running']]) {
    const { it, log } = make({ busy: () => true }), seen = [];
    it.watch(agent, (state) => seen.push(state?.phase ?? null));
    await it.run(agent);
    assert.deepEqual(seen, [null, ...(first === 'waiting' ? ['waiting'] : []), 'running', 'done']);
    assert.deepEqual(log, [...(first === 'waiting' ? ['idle'] : []), 'install', 'changed 1.1']);
  }
});
test('runs once at a time, and a page opened later sees it', async () => {
  let go; const { it, log } = make({ install: () => { log.push('install'); return new Promise((r) => { go = r; }); } });
  const run = it.run(devin); await new Promise(setImmediate); await it.run(devin);
  const seen = []; it.watch(devin, (state) => seen.push(state?.phase)); go(''); await run;
  assert.deepEqual(seen, ['running', 'done']); assert.equal(log.filter((x) => x === 'install').length, 1);
  it.watch(devin, (state) => seen.push(state)); assert.equal(seen.at(-1), null);
});
test('a failure gives its reason and can be tried again', async () => {
  const { it } = make({ install: async () => { throw 'No connection.'; } }), seen = [];
  it.watch(devin, (state) => seen.push(state)); await it.run(devin);
  assert.deepEqual(seen.at(-1), { phase: 'failed', text: 'Not updated. No connection.' }); assert.equal(it.active(devin), false);
});
