import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= {};
const { wanted, fieldsOf } = await import('../ui/env.js');
const { describe, AUTO } = await import('../ui/tasks.js');

test('what an agent asks for is checked before the user sees it', () => {
  assert.deepEqual(wanted([{ name: 'A_KEY', description: ' from  the\nsite ' }, { name: 'PORT', secret: false }]), [{ name: 'A_KEY', about: 'from the site', secret: true }, { name: 'PORT', about: '', secret: false }]);
  assert.match(wanted([{ name: 'A B' }]), /not a name/); assert.match(wanted([]), /1 to 20/); assert.match(wanted([{ name: 'A' }, { name: 'A' }]), /once/);
  const ok = fieldsOf([{ name: 'city', label: 'City' }, { name: 'size', label: 'Size', type: 'choice', options: ['S', 'M'] }, { name: 'KEY', label: 'Key', type: 'secret', required: true }]);
  assert.deepEqual(ok.map((x) => [x.name, x.kind, x.required]), [['city', 'text', false], ['size', 'choice', false], ['KEY', 'secret', true]]);
  for (const bad of [[{ name: 'x' }], [{ name: 'x', label: 'X', type: 'file' }], [{ name: 'x', label: 'X', type: 'choice', options: ['one'] }], [{ name: 'x-y', label: 'X' }], 'x']) assert.equal(typeof fieldsOf(bad), 'string');
});
test('the conversation shows a short line for the answer', () => {
  assert.equal(describe(`${AUTO} The user answered your card for environment variables.\n\nFile: .env\nSaved: A, B\n`), 'A, B saved. Continuing.');
  assert.equal(describe(`${AUTO} The user answered your form.\n\nForm: Shop\nSent: yes\n`), 'Shop filled in. Continuing.'); assert.equal(describe(`${AUTO} The user answered your form.\n\nForm: Shop\nSent: no\n`), 'The form was not filled in. Continuing.');
});
