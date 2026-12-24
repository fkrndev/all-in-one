import test from 'node:test';
import assert from 'node:assert/strict';
import { fields, collect, describeAnswer } from '../ui/questions.js';

const schema = { type: 'object', required: ['db', 'extras'], properties: {
  db: { type: 'string', title: 'Database', description: 'Which one?', oneOf: [{ const: 'pg', title: 'Postgres', description: 'Solid' }, { const: 'sq', title: 'SQLite' }] },
  extras: { type: 'array', minItems: 1, maxItems: 2, items: { anyOf: [{ const: 'a', title: 'Auth' }, { const: 'b', title: 'Billing' }, { const: 'c', title: 'Cache' }] } },
  note: { type: 'string' }, port: { type: 'integer', minimum: 1, maximum: 10 }, ok: { type: 'boolean', default: true } } };

test('every kind of field is read from the schema, in order', () => {
  assert.deepEqual(fields(schema).map((f) => [f.name, f.kind, f.multi, f.required]), [['db', 'choice', false, true], ['extras', 'choice', true, true], ['note', 'text', false, false], ['port', 'number', false, false], ['ok', 'boolean', false, false]]);
  assert.deepEqual(fields({ properties: { x: { type: 'string', enum: ['1', '2'] } } })[0].options.map((o) => o.label), ['1', '2']);
  assert.deepEqual(fields(undefined), []);
});

test('answers are complete and valid, or nothing is sent', () => {
  const list = fields(schema), get = (o) => collect(list, new Map(Object.entries(o)));
  assert.equal(get({ db: 'pg' }), null);
  assert.equal(get({ db: 'pg', extras: ['a', 'b', 'c'] }), null);
  assert.equal(get({ db: 'pg', extras: ['a'], port: '11' }), null);
  assert.equal(get({ db: 'pg', extras: ['a'], port: '1.5' }), null);
  const good = get({ db: 'pg', extras: ['a', 'c'], port: '3', ok: true, note: '' });
  assert.deepEqual(good, { db: 'pg', extras: ['a', 'c'], port: 3, ok: true });
  assert.equal(describeAnswer(list, good), 'Postgres · Auth, Cache · 3 · Yes');
});
