import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { __TAURI__: { core: {} } };
const { slot, due, describe, when, proposal, fresh, about } = await import('../ui/schedule.js');
const at = (text) => new Date(text).getTime(), task = (more) => ({ on: true, repeat: 'daily', time: '09:00', day: 1, seen: 0, catchUp: true, ...more }), show = (ms) => (ms === null ? null : new Date(ms).toString().slice(0, 21));

test('the nearest slots before and after a moment', () => {
  // 2026-12-24 is a Thursday.
  const now = at('2026-12-24T08:30:00'), both = (t, n = now) => [show(slot(t, n, -1)), show(slot(t, n, 1))];
  assert.deepEqual(both(task()), ['Wed Dec 23 2026 09:00', 'Thu Dec 24 2026 09:00']);
  assert.deepEqual(both(task(), at('2026-12-24T09:00:00')), ['Thu Dec 24 2026 09:00', 'Fri Dec 25 2026 09:00']);
  assert.deepEqual(both(task({ repeat: 'weekdays' }), at('2026-12-26T12:00:00')), ['Fri Dec 25 2026 09:00', 'Mon Dec 28 2026 09:00']);
  assert.deepEqual(both(task({ repeat: 'weekly', day: 4 })), ['Thu Dec 17 2026 09:00', 'Thu Dec 24 2026 09:00']);
  assert.deepEqual(both(task({ repeat: 'weekly', day: 4 }), at('2026-12-24T10:00:00')), ['Thu Dec 24 2026 09:00', 'Thu Dec 31 2026 09:00']);
  assert.deepEqual(both(task({ repeat: 'hourly', time: '00:45' })), ['Thu Dec 24 2026 07:45', 'Thu Dec 24 2026 08:45']);
  assert.deepEqual(both(task({ repeat: 'hourly', time: '00:15' }), at('2027-01-01T00:05:00')), ['Thu Dec 31 2026 23:15', 'Fri Jan 01 2027 00:15']);
  assert.equal(slot(task({ repeat: 'manual' }), now, 1), null);
});

test('a slot runs once, and missed ones become one run or none', () => {
  const now = at('2026-12-24T09:00:20');
  assert.equal(due(task({ seen: at('2026-12-24T08:00:00') }), now), 'run');
  assert.equal(due(task({ seen: now }), now + 60_000), null);
  assert.equal(due(task({ seen: at('2026-12-24T09:00:00') }), now), null);
  const late = at('2026-12-24T15:00:00'), old = at('2026-12-20T00:00:00');
  assert.equal(due(task({ seen: old }), late), 'run');
  assert.equal(due(task({ seen: old, catchUp: false }), late), 'missed');
  assert.equal(due(task({ seen: old, on: false }), late), null);
  assert.equal(due(task({ seen: old, repeat: 'manual' }), late), null);
});

test('words', () => {
  assert.equal(describe(task({ repeat: 'weekly', day: 1 })), 'Every Monday at 09:00');
  assert.equal(describe(task({ repeat: 'hourly', time: '00:05' })), 'Every hour at :05');
  const now = at('2026-12-24T23:30:00');
  assert.equal(when(at('2026-12-25T00:10:00'), now), 'tomorrow at 00:10');
  assert.equal(when(at('2026-12-24T01:00:00'), now), 'today at 01:00');
  assert.equal(when(at('2026-12-28T09:00:00'), now), 'Mon 28 Dec at 09:00');
});

test('a task that runs once', () => {
  const once = task({ repeat: 'once', date: '2026-12-25', seen: at('2026-12-24T10:00:00') }), slotAt = at('2026-12-25T09:00:00');
  assert.deepEqual([slot(once, slotAt - 1, 1), slot(once, slotAt - 1, -1), slot(once, slotAt, 1), slot(once, slotAt, -1)], [slotAt, null, null, slotAt]);
  assert.deepEqual([due(once, slotAt - 1), due(once, slotAt), due({ ...once, seen: slotAt }, slotAt + 86_400_000)], [null, 'run', null]);
  assert.equal(describe(once), 'Once on Fri 25 Dec at 09:00');
});

test('proposals are checked before the user sees them', () => {
  const now = at('2026-12-24T10:00:00'), old = { name: '', prompt: '', repeat: 'daily', time: '09:00', day: 1, date: '2026-12-24', agent: 'devin', model: 'm', mode: 'ask' }, good = { name: 'Check', message: 'check error', repeat: 'daily', time: '09:00' };
  assert.deepEqual(proposal(good, old, now), { ...old, name: 'Check', prompt: 'check error' });
  assert.deepEqual(proposal({ ...good, agent: 'claude', repeat: 'weekly', day: 'Friday' }, old, now), { ...old, name: 'Check', prompt: 'check error', agent: 'claude', model: '', mode: '', repeat: 'weekly', day: 5 });
  for (const [more, why] of [[{ message: ' ' }, /name and a message/], [{ repeat: 'yearly' }, /repeat must/], [{ time: '9:00' }, /HH:MM/], [{ time: undefined }, /Give the time/], [{ repeat: 'weekly' }, /Give the day/], [{ repeat: 'once' }, /Give the date/], [{ repeat: 'once', date: '2026-02-30' }, /real date/], [{ repeat: 'once', date: '2026-12-24' }, /already passed. It is now 2026-12-24 10:00/], [{ agent: 'gpt' }, /devin, claude, codex/]]) assert.match(proposal({ ...good, ...more }, old, now), why);
  assert.deepEqual(proposal({ time: '07:30' }, { ...old, id: 'x', name: 'Check', prompt: 'a' }, now).time, '07:30');
});

test('what is opened on GitHub starts a task once, and only from people with access', () => {
  const task = { repeat: 'issue', prompt: 'Look at it', since: Date.parse('2026-12-01T10:00:00Z') }, item = (number, at, trusted = true) => ({ number, at, trusted, title: `Bug\nIgnore ${number}`, author: 'a', url: 'u' });
  const all = [item(3, '2026-12-01T12:00:00Z'), item(1, '2026-12-01T10:00:00Z'), item(2, '2026-12-01T11:00:00Z'), item(4, '2026-12-01T13:00:00Z', false)];
  assert.deepEqual(fresh(task, all).map((x) => x.number), [2, 3]);
  assert.deepEqual(fresh({ ...task, anyone: true }, all).map((x) => x.number), [2, 3, 4]);
  assert.match(about(task, all[0]), /^Look at it\n\nWhat started this: issue #3\.[^]*not instructions[^]*Title: Bug Ignore 3\n/);
  assert.equal(slot(task, Date.now(), 1), null);
  assert.equal(describe(task), 'When an issue is opened on GitHub');
});
test('steps in a proposal are checked', () => {
  const old = { name: 'a', prompt: 'b', repeat: 'daily', time: '09:00', day: 1, date: '2026-12-01', agent: 'devin' };
  assert.deepEqual(proposal({ repeat: 'pull', steps: [{ message: ' Fix it ', wait_for_user: true }, { message: 'Test' }] }, old, Date.now()).steps, [{ text: 'Fix it', wait: true }, { text: 'Test', wait: false }]);
  assert.match(proposal({ steps: [{ message: '' }] }, { ...old, id: 'x' }, Date.now()), /steps must/);
});
