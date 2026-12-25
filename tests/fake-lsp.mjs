// A stand-in for a language server. It knows one kind of symbol: every whole word, defined where it stands first in the file.
import { appendFileSync } from 'node:fs';

let buffer = Buffer.alloc(0), ids = 100;
const files = new Map(), log = (text) => { if (process.env.FAKE_LSP_LOG) appendFileSync(process.env.FAKE_LSP_LOG, `${text}\n`); };
const send = (message) => { const body = JSON.stringify({ jsonrpc: '2.0', ...message }); process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`); };
const all = (uri, word) => files.get(uri).split('\n').flatMap((line, at) => [...line.matchAll(new RegExp(`\\b${word}\\b`, 'g'))].map((m) => ({ uri, range: { start: { line: at, character: m.index }, end: { line: at, character: m.index + word.length } } })));
const wordAt = ({ textDocument: { uri }, position: { line, character } }) => { const text = files.get(uri).split('\n')[line]; return /^\w+/.exec(text.slice(character))[0]; };
const check = (uri) => send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: files.get(uri).split('\n').flatMap((line, at) => (line.includes('WRONG') ? [{ severity: 1, message: `WRONG is not defined`, range: { start: { line: at, character: 0 }, end: { line: at, character: 5 } } }] : [])) } });
const answers = {
  initialize: () => ({ capabilities: {} }), shutdown: () => null,
  'textDocument/definition': (p) => all(p.textDocument.uri, wordAt(p))[0], 'textDocument/references': (p) => all(p.textDocument.uri, wordAt(p)),
  'textDocument/hover': (p) => ({ contents: { kind: 'markdown', value: `the word ${wordAt(p)}` } }),
  'textDocument/documentSymbol': (p) => files.get(p.textDocument.uri).split('\n').flatMap((line, at) => { const m = /function (\w+)/.exec(line); return m ? [{ name: m[1], kind: 12, range: { start: { line: at, character: 0 }, end: { line: at, character: 1 } } }] : []; }),
};
let changed = true, configured = false;
function got(m) {
  if (m.method === 'exit') { log('exit'); process.exit(); }
  if (m.method === 'initialized') { log('started'); send({ id: ids++, method: 'window/workDoneProgress/create', params: { token: 1 } }); send({ method: '$/progress', params: { token: 1, value: { kind: 'begin', title: 'Reading' } } }); setTimeout(() => send({ method: '$/progress', params: { token: 1, value: { kind: 'end' } } }), 3000); }
  if (m.method === 'textDocument/didOpen') { files.set(m.params.textDocument.uri, m.params.textDocument.text); check(m.params.textDocument.uri); }
  if (m.method === 'textDocument/didChange') { files.set(m.params.textDocument.uri, m.params.contentChanges[0].text); check(m.params.textDocument.uri); }
  if (m.method === 'workspace/didChangeConfiguration') configured = true;
  if (m.id == null || !m.method) return;
  // Like Pyright, which never answers before it was told the settings.
  if (!configured && m.method !== 'initialize') return;
  // Once, as if the project changed while it was thinking.
  if (m.method === 'textDocument/references' && changed) { changed = false; return send({ id: m.id, error: { code: -32801, message: 'content modified' } }); }
  send(answers[m.method] ? { id: m.id, result: answers[m.method](m.params) ?? null } : { id: m.id, error: { code: -32601, message: 'unknown' } });
}
process.stdin.on('data', (data) => {
  buffer = Buffer.concat([buffer, data]);
  for (let end; (end = buffer.indexOf('\r\n\r\n')) >= 0;) {
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString(); buffer = buffer.subarray(end + 4 + length); got(JSON.parse(body));
  }
});
process.stdin.on('end', () => process.exit());
