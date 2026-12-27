import test from 'node:test';
import assert from 'node:assert/strict';
import { progress } from '../ui/setup.js';

test('each line says how far its agent is', () => {
  assert.equal(progress('waiting'), 'Waiting…');
  assert.equal(progress('installing'), 'Installing…');
  assert.equal(progress('skipped'), 'Not installed');
  assert.equal(progress({ failed: 'No connection' }), 'No connection');
  assert.equal(progress(undefined, true), 'Ready');
  assert.match(progress(undefined, false), /not signed in/);
});
