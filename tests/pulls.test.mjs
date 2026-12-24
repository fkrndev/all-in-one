import test from 'node:test';
import assert from 'node:assert/strict';
import { fixRequest, pullWatch, trouble } from '../ui/pulls.js';

const pr = (more = {}) => ({ number: 7, url: 'https://github.com/x/y/pull/7', state: 'OPEN', headRefOid: 'a', headRefName: 'f', mergeable: 'MERGEABLE', checks: [{ name: 'test', result: 'failed', url: 'u' }, { name: 'b', result: 'passed' }], ...more });

test('each failure is reported once per commit, after all checks finished', () => {
  const first = trouble(pr(), [], {});
  assert.deepEqual([first.failed.length, first.conflict], [1, false]);
  assert.equal(trouble(pr(), [], { asked: first.key }), null);
  assert.ok(trouble(pr({ headRefOid: 'b' }), [], { asked: first.key }));
  assert.equal(trouble(pr({ checks: [{ name: 'test', result: 'failed' }, { name: 'b', result: 'running' }] }), [], {}), null);
  assert.ok(trouble(pr({ checks: [], mergeable: 'CONFLICTING' }), [], {}).conflict);
  const comments = [{ id: 'l1', who: 'alex', path: 'a.js', line: 3, text: 'edit\nthis' }];
  const what = trouble(pr(), comments, { asked: first.key });
  assert.deepEqual([what.failed.length, what.comments.length], [0, 1]);
  assert.equal(trouble(pr(), comments, { asked: first.key, seen: ['l1'] }), null);
  assert.match(fixRequest(pr(), what), /alex commented on `a\.js` line 3:\n {3}> edit\n {3}> this\n\n[^]*Never force-push/);
});

test('watching asks, gives up after five tries, and archives finished work', async () => {
  const saved = {}, store = { get: (k, d) => saved[k] ?? d, set: (k, v) => { saved[k] = v; } }, sent = [], told = [], s = { cwd: 'x' };
  let now = pr(), branch = 'f', archived = 0, on = true;
  const w = pullWatch({ store, find: (m) => (m === 'm' ? s : null), resting: () => true, send: (_, t) => sent.push(t), tell: (_, t) => told.push(t), changed() {}, archives: () => on, archive: () => { archived++; return true; }, every: 1e9, invoke: async (name) => ({ pr_view: now, pr_comments: [], git_state: { branch } })[name] });
  w.turn('m', 7, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 1);
  await w.tick(); assert.equal(sent.length, 1);
  branch = 'other'; now = pr({ headRefOid: 'b' }); await w.tick(); await w.tick();
  assert.deepEqual([sent.length, told.length], [1, 1]);
  branch = 'f';
  for (const head of ['c', 'd', 'e', 'g', 'h']) { now = pr({ headRefOid: head }); await w.tick(); }
  assert.equal(sent.length, 5);
  assert.match(told.at(-1), /stopped after 5 tries/);
  assert.equal(w.fixing('m', 7), false);
  now = pr({ state: 'MERGED' }); await w.tick(); await w.tick();
  assert.equal(archived, 1);
});
