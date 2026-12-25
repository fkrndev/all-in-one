// The tools that only Devin gets: monitor, workflow and the language server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { monitors } from '../ui/monitor.js';
import { plan, briefing, workflows } from '../ui/workflow.js';
import { language } from '../ui/language.js';
import { describe, isAuto } from '../ui/tasks.js';

const tick = () => new Promise(setImmediate), text = (r) => r.content[0].text;

test('monitored lines arrive together, only those that match, until it is stopped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = {}, sent = [], lines = []; let on, stopped = 0, busy = false, may = true;
  const m = monitors({ open: async (_, file, run) => { if (file === 'no') throw new Error('Not allowed.'); on = run; return { path: `d:\\${file}`, exists: file !== 'later', stop: () => stopped++ }; }, nudge: (_, x) => { if (may) sent.push(x); return may; }, tell: (_, ...line) => lines.push(line), note: (_, x) => lines.push([x]), busy: () => busy });
  for (const args of [{ note: 'x' }, { file: 'a' }, { file: 'a', note: 'x', pattern: '(' }, { file: 'no', note: 'x' }]) assert.equal((await m.start(s, args)).isError, true);
  assert.match(text(await m.start(s, { file: 'web.log', pattern: 'ready|error', note: 'Tell me' })), /Monitoring d:\\web\.log\. Only lines added from now on/);
  on(['starting', 'server READY', '']); on(['Error: kiwi']); t.mock.timers.tick(1499); assert.equal(sent.length, 0); t.mock.timers.tick(1);
  assert.equal(sent.length, 1); assert.ok(isAuto(sent[0]) && /```\nserver READY\nError: kiwi\n```/.test(sent[0]) && /Your note: Tell me/.test(sent[0])); assert.equal(describe(sent[0]), 'New lines in web.log. Continuing.');
  busy = true; on(['error 2']); t.mock.timers.tick(1500); on(['error 3']); t.mock.timers.tick(1500); assert.equal(sent.length, 1); busy = false; t.mock.timers.tick(1500); assert.match(sent[1], /error 2\nerror 3/);
  on(Array.from({ length: 60 }, (_, i) => `error n${i}`)); t.mock.timers.tick(1500); assert.match(sent[2], /20 earlier lines are left out/);
  assert.equal(m.drop(s, { file: 'other' }).isError, true); assert.match(text(m.drop(s, {})), /web\.log/); assert.equal(stopped, 1); on(['error 4']); t.mock.timers.tick(5000); assert.equal(sent.length, 3); assert.equal(m.count(s), 0);
  await m.start(s, { file: 'a', note: 'x' }); await m.start(s, { file: 'a', note: 'y' }); assert.equal(m.count(s), 1); assert.equal(stopped, 2);
  may = false; on(['z']); t.mock.timers.tick(1500); assert.equal(m.count(s), 0, 'over once the agent may not go on by itself'); assert.match(lines.at(-1)[0], /no longer monitored/);
});

const step = (id, after = [], changes = false) => ({ id, title: `Do ${id}`, task: `task ${id}`, after, changes });
test('a plan is checked before it runs', () => {
  assert.equal(plan([step('a')]), 'Give 2 to 12 steps.'); assert.match(plan([step('a'), step('a')]), /an id of its own/); assert.match(plan([step('a'), step('b', ['c'])]), /no step “c”/);
  assert.match(plan([step('a', ['b']), step('b', ['a']), step('c')]), /wait for each other: a, b/); assert.match(plan([step('a'), { id: 'b' }]), /Every step needs/); assert.equal(plan([step('a'), step('b', ['a'])]).length, 2);
});
test('steps run together where they can, get earlier results, and one failure stops only what needs it', async () => {
  const s = { agents: new Map() }, sent = [], started = [], removed = []; let canceled = 0, allowed = true;
  const w = workflows({ allow: async () => allowed, create: async () => ({ log: [] }), run: (x, kind, words) => new Promise((ok, bad) => started.push({ x, kind, words, ok: (reply, files = []) => ok({ reply, files }), bad })), cancel: () => canceled++, remove: (x) => removed.push(x), changed: () => {}, nudge: (_, x) => sent.push(x) });
  assert.match(text(await w.start(s, { title: 'Look around', note: 'Sum it up', steps: [step('a'), step('b'), step('c', ['a']), step('d', ['b']), step('w1', [], true), step('w2', [], true)] })), /Started “Look around” with 6 steps/);
  await tick(); assert.deepEqual(started.map((x) => /# Your step: Do (\w+)/.exec(x.words)[1]), ['a', 'b', 'w1']); assert.deepEqual(started.map((x) => x.kind), ['ask', 'ask', 'assign']);
  assert.equal((await w.start(s, { title: 'x', note: 'y', steps: [step('a'), step('b')] })).isError, true);
  started[0].ok('kiwi'); await tick(); await tick(); assert.match(started[3].words, /# Your step: Do c[^]*Result of a\n\nkiwi/);
  started[1].bad(new Error('broke')); await tick(); await tick(); assert.equal(started.length, 4, 'd never starts, w2 waits for w1');
  started[2].ok('done', ['x.js']); await tick(); await tick(); assert.match(started[4].words, /Do w2/); started[3].ok('C'); started[4].ok('W'); await tick(); await tick(); await tick();
  assert.equal(sent.length, 1); assert.match(sent[0], /Steps: 6, failed: 2[^]*## a: Do a\n\nkiwi[^]*## b: Do b \(failed\)\n\nbroke[^]*“b” failed[^]*Files changed: x\.js/); assert.equal(describe(sent[0]), 'Look around has ended. Continuing.'); assert.equal(removed.length, 5); assert.ok([...s.agents.values()].every((x) => x.end));
  await w.start(s, { title: 'Two', note: 'n', steps: [step('a'), step('b', ['a'])] }); await tick(); w.stop(s); assert.equal(canceled, 1); started.at(-1).bad('canceled'); await tick(); await tick(); await tick(); assert.equal(sent.length, 1); assert.equal(w.running(s), false);
  allowed = false; assert.match(text(await w.start(s, { title: 'No', note: 'n', steps: [step('a'), step('b')] })), /did not allow/); assert.equal(w.running(s), false);
  assert.ok(briefing(plan([step('a'), step('b')])[0], new Map()).includes('do not change any files'));
});

test('the language server is allowed once per session, and a missing one is named', async () => {
  const s = { cwd: 'd:\\p', folders: [] }, calls = []; let server = null, asked = 0, yes = false;
  const l = language({ find: () => s, allow: async () => { asked++; return yes; }, invoke: async (name, args) => { calls.push([name, args]); return name === 'lsp_about' ? { language: 'Rust', server, path: 'c:\\ra.exe', install: 'rustup component add rust-analyzer' } : 'found'; } });
  const ask = (tool, args) => l.answer({ caller: 'a', tool, args });
  assert.match(text(await ask('problems', { file: 'a.rs' })), /not installed[^]*rustup component add/); server = 'rust-analyzer';
  assert.match(text(await ask('definition', { file: 'a.rs' })), /Give the line/); assert.match(text(await ask('problems', { file: 'a.rs' })), /did not allow/); yes = true;
  assert.equal(text(await ask('problems', { file: 'a.rs' })), 'found'); await ask('references', { file: 'a.rs', line: 3, symbol: 'go' }); assert.equal(asked, 2);
  assert.deepEqual(calls.at(-1), ['lsp_ask', { folders: ['d:\\p'], action: 'references', file: 'a.rs', line: 3, symbol: 'go', query: null }]);
});
