// Devin tiruan untuk mencoba All in One Code tanpa memakai kuota. Jalankan lewat `AIO_DEVIN=...\tests\fake-devin.cmd`.
// Sesi disimpan di file FAKE_DEVIN_STATE supaya bertahan saat prosesnya dimatikan.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

const args = process.argv.slice(2).join(' ');
if (args === 'auth status') { console.log('User:\n  Name:              Tes Akun\n  Email:             tes@example.com\n\nAccount:\n  Tier:              Devin Pro'); process.exit(); }
if (args === 'mcp login example_server') { console.log('Logged in.'); process.exit(); }
if (args === 'mcp list') { console.log('Configured MCP servers\n\n  • example_server\n    Command: cmd.exe\n\n  ✗ chrome-devtools  (disabled)\n    Command: npx x'); process.exit(); }
if (args === 'skills list') { console.log('Skills  1 available\n\n  /pdf                        user, model  Work with PDF files'); process.exit(); }
if (args === 'models list') { console.log('Available models (3 families)\n\nAdaptive (adaptive)\n  adaptive  Adaptive  [$0.5 / 1M Input · $0.1 / 1M Cached input · $2 / 1M Output]\n\nSWE-2.1 (swe-2.1)\n  swe-2-1-medium            SWE-2.1 Medium            [262K context, Free]\n  swe-2-1-medium-lightning  SWE-2.1 Ultrafast Medium  [262K context, $5 / 1M Input · $0.5 / 1M Cached input · $25 / 1M Output]\n\nClaude Opus 5.6 (claude-opus-5.6)\n  claude-opus-5-6  Claude Opus 5.6  [1M context, $4 / 1M Input · $0.2 / 1M Cached input · $20 / 1M Output]'); process.exit(); }
if (!args.startsWith('acp')) { console.log('Nothing here.'); process.exit(); }

const file = process.env.FAKE_DEVIN_STATE ?? `${tmpdir()}/fake-devin.json`;
const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const save = () => writeFileSync(file, JSON.stringify(db));
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pending = new Map(), turns = new Map(), empty = new Map(), shells = new Map();

const pick = (list) => list.map(([value, name]) => ({ value, name }));
const options = (o) => [
  { id: 'mode', name: 'Session Mode', category: 'mode', type: 'select', currentValue: o.mode, options: pick([['accept-edits', 'Code'], ['smart', 'Smart'], ['ask', 'Ask'], ['plan', 'Plan'], ['bypass', 'Bypass Permissions']]) },
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: o.model, options: pick([['adaptive', 'Adaptive'], ['swe-2-1-medium', 'SWE-2.1 Medium'], ['claude-opus-5-6', 'Claude Opus 5.6'], ...Array.from({ length: 16 }, (_, i) => [`m${i}`, `Model ${i}`])]) },
  { id: 'thought_level', name: 'Effort', category: 'thought_level', type: 'select', currentValue: o.thought_level, options: pick([['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['max', 'Max']]) },
  { id: 'speed', name: 'Speed', category: 'model_config', type: 'select', currentValue: o.speed, options: pick([['standard', 'Standard'], ['ultrafast', 'Ultrafast']]) },
];

function update(id, u, keep = true) {
  if (keep) { db[id]?.log.push(u); save(); }
  send({ method: 'session/update', params: { sessionId: id, update: u } });
}

async function turn(id, text) {
  const state = turns.get(id), s = db[id];
  const say = (sessionUpdate, t) => update(id, { sessionUpdate, content: { type: 'text', text: t } });
  const tool = async (toolCallId, call, done = {}) => {
    update(id, { sessionUpdate: 'tool_call', toolCallId, ...call }); await sleep(60);
    update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: state.stopped ? 'failed' : 'completed', ...done });
  };
  const plan = (n) => update(id, { sessionUpdate: 'plan', entries: ['Edit app.js', 'Create new.txt', 'Run ping'].map((content, i) => ({ content, status: i < n ? 'completed' : i === n ? 'in_progress' : 'pending' })) });
  const diff = (path, oldText, newText) => { writeFileSync(path, newText); return [{ type: 'diff', path, oldText, newText }]; };
  say('agent_thought_chunk', 'Thinking about it.');
  update(id, { sessionUpdate: 'usage_update', used: 52000, size: 262144 }, false);
  await sleep(150);
  if (text.includes('QUOTA')) throw new Error('Your daily usage quota has been exhausted.');
  if (text.includes('WORK')) {
    plan(0);
    await tool(randomUUID(), { title: 'Edit file', kind: 'edit', content: diff(`${s.cwd}\\src\\app.js`, 'let a = 1;\nlet b = 2;\n', 'let a = 10;\nlet b = 2;\n') });
    plan(1);
    await tool(randomUUID(), { title: 'Write file', kind: 'edit', content: diff(`${s.cwd}\\src\\new.txt`, undefined, 'one line\n') });
    plan(2);
    const call = randomUUID(), command = 'ping -n 5 127.0.0.1';
    update(id, { sessionUpdate: 'tool_call', toolCallId: call, title: 'Ran ping', kind: 'execute', rawInput: { command } });
    const outcome = await new Promise((r) => { const key = randomUUID(); pending.set(key, r); send({ id: key, method: 'session/request_permission', params: { sessionId: id, toolCall: { toolCallId: call, _meta: { 'cognition.ai/editableCommand': command } }, options: [
      { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'allow_session', name: 'Yes, allow `ping` commands (this session)', kind: 'allow_always' }, { optionId: 'switch_bypass', name: 'Yes, switch to bypass mode', kind: 'allow_always' }, { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }] } }); });
    const allowed = outcome.optionId?.startsWith('allow');
    await sleep(700);
    update(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? 'Reply from 127.0.0.1' : 'Denied' } }] });
    if (allowed) plan(3);
  }
  if (text.includes('AUTH')) send({ method: '_cognition.ai/mcp/authorizationRequired', params: { serverName: 'example_server', authorizationUrl: 'https://example.com' } });
  if (text.includes('MANY')) for (let i = 1; i <= 7; i++) await tool(randomUUID(), { title: 'Write file', kind: 'edit', content: diff(`${s.cwd}\\src\\file${i}.${i % 2 ? 'py' : 'md'}`, undefined, 'x\n') });
  // Bentuk pesannya mengikuti rekaman Devin 3000.17.16. sh1 selesai sendiri, sh2 jalan sampai dihentikan, sh3 tidak bisa dihentikan.
  const again = text.includes('LOOP') || text.includes('Command: loop');
  if (text.includes('BACKGROUND') || again) for (const [shell, command, ms] of again ? [[randomUUID().slice(0, 6), 'loop', 100]] : [['sh1', 'npm run build', 2500], ['sh2', 'npm run dev -- --port 5173 --host 127.0.0.1', 0], ...(text.includes('STUBBORN') ? [['sh3', 'stubborn', 0]] : [])]) {
    const toolCallId = randomUUID(), exec = { 'cognition.ai/inferenceToolName': 'exec' };
    const post = (u, keep) => update(id, { sessionUpdate: 'tool_call_update', toolCallId, ...u }, keep);
    update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'Ran npm', kind: 'execute', rawInput: { command, timeout: 0 }, _meta: exec });
    post({ status: 'in_progress', _meta: exec });
    post({ status: 'in_progress', _meta: { ...exec, 'cognition.ai/background': true, 'cognition.ai/backgroundRequested': true, 'cognition.ai/backgroundShellId': shell, 'cognition.ai/backgroundCommand': command } });
    let lines = '';
    const preview = setInterval(() => post({ content: [{ type: 'content', content: { type: 'text', text: (lines += `${command} output\n`) } }], _meta: { 'cognition.ai/terminalPreview': true } }, false), 300);
    const exit = (exit_code) => { clearInterval(preview); shells.delete(shell); post({ status: 'completed', content: [{ type: 'content', content: { type: 'text', text: lines } }], _meta: { ...exec, terminal_exit: { terminal_id: shell, exit_code, signal: null } } }); };
    shells.set(shell, exit);
    if (ms) setTimeout(() => exit(2), ms);
  }
  for (let i = 0; text.includes('SLOW') && i < 100 && !state.stopped; i++) { say('agent_message_chunk', `${i} `); await sleep(100); }
  if (text.includes('CHOOSE')) {
    const key = randomUUID(), answer = await new Promise((r) => { pending.set(key, r); send({ id: key, method: 'elicitation/create', params: { mode: 'form', sessionId: id, message: 'Two quick questions', requestedSchema: { type: 'object', required: ['db', 'extras'], properties: {
      db: { type: 'string', title: 'Database', description: 'Which database should I use?', oneOf: [{ const: 'pg', title: 'Postgres', description: 'Best for production' }, { const: 'sq', title: 'SQLite', description: 'Nothing to install' }] },
      extras: { type: 'array', title: 'Extras', description: 'What else should I set up?', minItems: 1, items: { anyOf: [{ const: 'auth', title: 'Login' }, { const: 'mail', title: 'Email' }] } }, note: { type: 'string', title: 'Anything else?' } } } } }); });
    say('agent_message_chunk', `Answer: ${JSON.stringify(answer)}`);
    return 'end_turn';
  }
  if (text.includes('ASKME')) { say('agent_message_chunk', 'Two options.\n\nWhich one do you want?'); return 'end_turn'; }
  if (!state.stopped) say('agent_message_chunk', `**Echo:** ${text}${state.extra.map((x) => ` + ${x}`).join('')}`);
  return state.stopped ? 'cancelled' : 'end_turn';
}

const handlers = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'fake' } }),
  // Seperti Devin asli, sesi kosong hilang kalau prosesnya mati.
  'session/new': ({ cwd }) => {
    const id = `fake-${randomUUID().slice(0, 8)}`, o = { mode: 'accept-edits', model: 'adaptive', thought_level: 'medium', speed: 'standard' };
    empty.set(id, { cwd, title: '', o, log: [], at: new Date().toISOString() });
    send({ method: 'session/update', params: { sessionId: id, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Force conversation compaction' }, { name: 'plan', description: 'Switch to Plan mode' }] } } });
    return { sessionId: id, configOptions: options(o) };
  },
  'session/list': ({ cursor }) => {
    const all = Object.entries(db), at = Number(cursor ?? 0);
    return { sessions: all.slice(at, at + 2).map(([sessionId, s]) => ({ sessionId, cwd: s.cwd, title: s.title, updatedAt: s.at, _meta: { 'cognition.ai/hasUserMessages': true } })), ...(at + 2 < all.length ? { nextCursor: String(at + 2) } : {}) };
  },
  'session/load': ({ sessionId }) => {
    const s = db[sessionId];
    if (!s) throw new Error('Session not found');
    for (const u of s.log) update(sessionId, u, false);
    return { configOptions: options(s.o) };
  },
  'session/delete': ({ sessionId }) => { delete db[sessionId]; empty.delete(sessionId); save(); return {}; },
  '_cognition.ai/session/rename': ({ sessionId, title }) => { db[sessionId].title = title; save(); return {}; },
  'session/set_config_option': ({ sessionId, configId, value }) => {
    const { o } = db[sessionId] ?? empty.get(sessionId);
    o[configId] = value;
    if (configId === 'model') o.thought_level = 'medium';
    save();
    return { configOptions: options(o) };
  },
  '_cognition.ai/terminal/killBackgroundShell': ({ shellId }) => { if (shellId !== 'sh3') shells.get(shellId)?.(1); return {}; },
  'session/cancel': ({ sessionId }) => { const t = turns.get(sessionId); if (t) t.stopped = true; },
  'session/prompt': async ({ sessionId, prompt }) => {
    if (empty.has(sessionId)) { db[sessionId] = empty.get(sessionId); empty.delete(sessionId); }
    const s = db[sessionId], text = prompt.map((b) => (b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : `[${decodeURIComponent(b.uri)}]`)).join(' ');
    const meta = { 'cognition.ai/clientMessageId': randomUUID() };
    s.title ||= text.slice(0, 40); s.at = new Date().toISOString();
    for (const content of prompt) s.log.push({ sessionUpdate: 'user_message_chunk', content, _meta: meta });
    save();
    const running = turns.get(sessionId);
    if (running) { running.extra.push(text); return { stopReason: await running.done }; }
    const state = { extra: [], stopped: false };
    turns.set(sessionId, state);
    state.done = turn(sessionId, text).finally(() => turns.delete(sessionId));
    return { stopReason: await state.done };
  },
};

createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (!m.method) { pending.get(m.id)?.(m.result.outcome ?? m.result); pending.delete(m.id); return; }
  try {
    const result = await handlers[m.method](m.params);
    if (m.id !== undefined) send({ id: m.id, result });
  } catch (error) { send({ id: m.id, error: { code: -32603, message: error.message } }); }
}).on('close', () => process.exit());
