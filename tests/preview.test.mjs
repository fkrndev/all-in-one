import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.window = { __TAURI__: { core: {} } };
const { address, isLocal } = await import('../ui/preview.js');

test('addresses are completed the way browsers do, and only for web pages', () => {
  assert.equal(address('3000'), 'http://localhost:3000/');
  assert.equal(address(' localhost:5173/a b '), 'http://localhost:5173/a%20b');
  assert.equal(address('example.com'), 'https://example.com/');
  for (const bad of ['file:///C:/x', 'javascript://x', 'chrome://settings', '', 'http://']) assert.equal(address(bad), null, bad);
});

test('only this computer needs no permission', () => {
  for (const url of ['http://localhost:1/', 'http://127.0.0.1/', 'http://a.localhost/', 'http://[::1]:3/']) assert.ok(isLocal(url), url);
  for (const url of ['https://example.com/', 'http://localhost.evil.com/', 'http://127.0.0.1.evil.com/', 'http://192.168.1.1/', 'x']) assert.ok(!isLocal(url), url);
});
