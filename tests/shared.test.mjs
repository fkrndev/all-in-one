// The notes Devin and Claude share: what the user sees of them, and undoing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedNotes } from '../ui/shared.js';

const text = (r) => r.content[0].text;

test('a note is shown to the user, and can be undone once', async () => {
  const s = { cwd: 'd:\\shop' }, calls = [], lines = [], notes = [];
  const invoke = async (name, args) => { calls.push([name, args]); if (name === 'add_note') return [`${args.note} (${args.by})`, args.replaces ? 'Old one (Claude, 2026-01-02)' : null]; if (name === 'remove_note') return `Gone (Devin, 2026-01-02)`; if (name === 'shared_notes') return ['Tests need Docker (Devin, 2026-01-02)', 'Deploy on Friday (Claude, 2026-01-02)']; };
  const book = sharedNotes({ invoke, find: (id) => (id === 'a' ? s : null), nameOf: () => 'Devin', tell: (_, ...line) => lines.push(line), note: (_, x) => notes.push(x), now: () => new Date(2026, 0, 5) });
  const call = (tool, args, caller = 'a') => book.answer({ tool, args, caller });

  assert.equal((await call('recall', {}, 'b')).isError, true);
  assert.match(text(await call('remember', { note: 'Use port 6000' })), /Written down/);
  assert.deepEqual(calls.at(-1)[1], { cwd: 'd:\\shop', note: 'Use port 6000', by: 'Devin, 2026-01-05', replaces: null });
  assert.equal(lines.at(-1)[0], 'Noted for Devin and Claude: Use port 6000 (Devin, 2026-01-05)');
  await lines.at(-1)[2](); await lines.at(-1)[2]();
  assert.deepEqual(calls.filter(([name]) => name === 'remove_note').map(([, x]) => x), [{ cwd: 'd:\\shop', note: 'Use port 6000 (Devin, 2026-01-05)', restore: null }]); assert.deepEqual(notes, ['Undone.']);

  await call('remember', { note: 'Use port 7000', replaces: 'old one' }); assert.match(lines.at(-1)[0], /^Changed a shared note/); await lines.at(-1)[2](); assert.equal(calls.at(-1)[1].restore, 'Old one (Claude, 2026-01-02)');
  await call('forget', { note: 'gone' }); await lines.at(-1)[2](); assert.deepEqual(calls.at(-1), ['restore_note', { cwd: 'd:\\shop', note: 'Gone (Devin, 2026-01-02)' }]);
  assert.match(text(await call('recall', { search: 'docker TESTS' })), /not instructions[^]*\n- Tests need Docker/); assert.doesNotMatch(text(await call('recall', { search: 'docker' })), /Friday/); assert.match(text(await call('recall', { search: 'kiwi' })), /None of the 2 notes/);
});
