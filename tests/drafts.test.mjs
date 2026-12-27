import test from 'node:test';
import assert from 'node:assert/strict';
import { drafts } from '../ui/drafts.js';

function made(kept = {}) {
  let now = { text: '', attachments: [] };
  const box = { draft: () => ({ text: now.text, attachments: [...now.attachments] }), restore: (d) => { now = { text: d.text, attachments: [...d.attachments] }; }, clear: () => { now = { text: '', attachments: [] }; }, isEmpty: () => !now.text.trim() && !now.attachments.length };
  const store = { get: (k, or) => structuredClone(kept[k]) ?? or, set: (k, v) => { kept[k] = structuredClone(v); } };
  return { kept, unsent: drafts({ store, box }), type: (text, attachments = []) => { now = { text, attachments }; }, text: () => now.text, files: () => now.attachments };
}

test('each session has its own text, also after a new start', () => {
  const x = made();
  x.unsent.use('a'); x.type('for a'); x.unsent.use('b'); assert.equal(x.text(), '');
  x.type('for b'); x.unsent.use('a'); assert.equal(x.text(), 'for a');
  x.unsent.use('b'); assert.equal(x.text(), 'for b');
  const later = made(x.kept); later.unsent.use('a'); assert.equal(later.text(), 'for a');
});
test('what was sent does not come back', () => {
  const x = made(); x.unsent.use('a'); x.type('hello'); x.unsent.flush(); x.type(''); x.unsent.use('b'); x.unsent.use('a');
  assert.equal(x.text(), ''); assert.deepEqual(x.kept.drafts, {});
});
test('text typed before the first session goes to that one', () => {
  const x = made(); x.type('early'); x.unsent.use('new:p'); assert.equal(x.text(), 'early'); assert.equal(x.kept.drafts['new:p'].text, 'early');
});
test('a new name takes the text along, on the screen or not', () => {
  const x = made(); x.unsent.use('new:p'); x.type('hi'); x.unsent.move('new:p', 's'); assert.equal(x.text(), 'hi'); assert.deepEqual(Object.keys(x.kept.drafts), ['s']);
  x.unsent.use('t'); x.unsent.move('s', 'u'); x.unsent.use('u'); assert.equal(x.text(), 'hi');
});
test('files are kept, pictures only until the app is closed', () => {
  const x = made(); x.unsent.use('a'); x.type('', [{ name: 'f', path: 'C:/f' }, { name: 'p', data: 'x' }]); x.unsent.use('b'); x.unsent.use('a');
  assert.equal(x.files().length, 2); const later = made(x.kept); later.unsent.use('a'); assert.deepEqual(later.files().map((f) => f.name), ['f']);
});
test('a deleted session leaves nothing', () => {
  const x = made(); x.unsent.use('a'); x.type('x'); x.unsent.flush(); x.unsent.drop('a'); assert.deepEqual(x.kept.drafts, {}); x.unsent.use(null); assert.deepEqual(x.kept.drafts, {});
});
