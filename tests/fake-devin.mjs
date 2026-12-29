// A stand-in for Devin to try All in One Code without using any quota. Run it through `AIO_DEVIN=...\tests\fake-devin.cmd`.
// Sessions are kept in the file FAKE_DEVIN_STATE, so they survive when the process ends.
import { appendFileSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

// Connectors: what was asked for is written to FAKE_MCP_LOG instead of being installed.
if (process.env.FAKE_MCP_LOG && process.argv[2] === 'mcp' && ['add', 'add-json', 'remove', 'login'].includes(process.argv[3])) {
  const args = process.argv.slice(2), input = args.includes('-') ? readFileSync(0, 'utf8') : null;
  appendFileSync(process.env.FAKE_MCP_LOG, `${JSON.stringify({ agent: 'devin', args, input, secret: process.env.MCP_CLIENT_SECRET })}\n`);
  if (args[2] === 'taken') { console.error('Server taken already exists'); process.exit(1); }
  process.exit();
}
const args = process.argv.slice(2).join(' ');
if (process.env.FAKE_MCP_LOG && process.argv[2] === 'plugins') {
  const log = process.env.FAKE_MCP_LOG, done = (existsSync(log) ? readFileSync(log, 'utf8') : '').includes('example/tool --local -y'.split(' ').join('","'));
  if (process.argv[3] === 'list') console.log(done ? 'Plugins  1 installed\n\n  tool  v2.0.0  example/tool\n' : 'No plugins installed.');
  else if (!args.endsWith('-y')) console.log('This install will add:\n  • tool v2.0.0\n      /tool:hello\nProceed with install? [y/N] Aborted.');
  else appendFileSync(log, `${JSON.stringify({ args: process.argv.slice(2) })}\n`);
  process.exit();
}
// The version is kept next to the data, so that an update can be imitated.
const versionFile = `${process.env.FAKE_DEVIN_STATE}.version`, version = existsSync(versionFile) ? readFileSync(versionFile, 'utf8') : '3000.17.16';
if (args === '--version') { console.log(`devin ${version} (fake)`); process.exit(); }
// Like the real one on Windows, which only names the command to run.
if (args === 'update' && existsSync(`${process.env.FAKE_DEVIN_STATE}.site`)) { console.log(`\n ◆ To update, run: irm ${process.env.AIO_DEVIN_SITE}install.ps1 | iex`); process.exit(); }
if (args === 'update') { writeFileSync(versionFile, '3000.18.2'); console.log('Updated to 3000.18.2'); process.exit(); }
if (args === 'auth status') { console.log('User:\n  Name:              Test Account\n  Email:             test@example.com\n\nAccount:\n  Tier:              Devin Pro'); process.exit(); }
if (args === 'mcp login example_server') { console.log('Logged in.'); process.exit(); }
if (args === 'mcp list') { console.log('Configured MCP servers\n\n  • example_server\n    Command: cmd.exe\n\n  ✗ chrome-devtools  (disabled)\n    Command: npx x'); process.exit(); }
if (args === 'skills list') { console.log('Skills  1 available\n\n  /pdf                        user, model  Work with PDF files'); process.exit(); }
if (/^mcp (enable|disable) /.test(args)) process.exit();
if (args === 'models list') { console.log('Available models (3 families)\n\nAdaptive (adaptive)\n  adaptive  Adaptive  [$0.5 / 1M Input · $0.1 / 1M Cached input · $2 / 1M Output]\n\nSWE-2.1 (swe-2.1)\n  swe-2-1-medium            SWE-2.1 Medium            [262K context, Free]\n  swe-2-1-medium-lightning  SWE-2.1 Ultrafast Medium  [262K context, $5 / 1M Input · $0.5 / 1M Cached input · $25 / 1M Output]\n\nClaude Opus 5.6 (claude-opus-5.6)\n  claude-opus-5-6  Claude Opus 5.6  [1M context, $4 / 1M Input · $0.2 / 1M Cached input · $20 / 1M Output]'); process.exit(); }
if (!args.startsWith('acp')) { console.log('Nothing here.'); process.exit(); }

const file = process.env.FAKE_DEVIN_STATE ?? `${tmpdir()}/fake-devin.json`;
const db = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const save = () => writeFileSync(file, JSON.stringify(db));
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
/** How long starting takes, for tests of waiting. */
const slow = () => { try { return Number(readFileSync(`${process.env.FAKE_DEVIN_STATE}.slow`, 'utf8')); } catch { return 0; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Separates the handover note from the user's message. */
const split = (whole) => { const [, note = '', text = whole] = whole.match(/^(<handoff id=[^]*?<\/handoff>)\s*([^]*)$/) ?? []; return { note, text }; };
const pending = new Map(), turns = new Map(), empty = new Map(), shells = new Map(), agents = new Map();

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

// Steps for revert and fork, one for every user message.
const steps = (s) => { const seen = new Map(); for (const u of s.log) { const key = u._meta?.['cognition.ai/clientMessageId']; if (u.sessionUpdate === 'user_message_chunk' && u.content.type === 'text' && !seen.has(key)) seen.set(key, u.content.text); }
  return [...seen].map(([stepId, text], i) => ({ stepId, stepNumber: i + 1, kind: 'prompt', userMessageId: stepId, revertTargetNodeId: i, forkTargetNodeId: i + 1, summary: text.length > 57 ? `${text.slice(0, 57)}...` : text })); };
const tellSteps = (id) => send({ method: '_cognition.ai/revert/stepsUpdated', params: { sessionId: id, steps: steps(db[id]) } });
const cutAt = (s, stepId) => s.log.findIndex((u) => u._meta?.['cognition.ai/clientMessageId'] === stepId);
/** File changes after a step, newest first. */
const undo = (s, stepId) => s.log.slice(cutAt(s, stepId)).flatMap((u) => (u.sessionUpdate === 'tool_call' ? u.content ?? [] : [])).filter((c) => c.type === 'diff').reverse();
const servers = [{ serverId: 'example_server', disabled: false, disabledTools: ['delete_all'], connectionStatus: 'not_started', sourcePath: 'C:\\mcp.json', scope: 'global', transport: 'stdio', command: 'cmd.exe', args: ['/c', 'x'] }, { serverId: 'chrome-devtools', disabled: true, disabledTools: [], connectionStatus: 'not_started', sourcePath: 'C:\\mcp.json', scope: 'global', transport: 'stdio', command: 'npx' }];
const EDITED = /Run exactly this instead:\n```\n([^]*?)\n```/;

/** Asks for permission and then "runs" one command. */
async function run(id, command) {
  const toolCallId = randomUUID();
  update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'Ran it', kind: 'execute', rawInput: { command } });
  const outcome = await new Promise((r) => { const key = randomUUID(); pending.set(key, r); send({ id: key, method: 'session/request_permission', params: { sessionId: id, toolCall: { toolCallId, _meta: { 'cognition.ai/editableCommand': command } }, options: [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }] } }); });
  const allowed = outcome.optionId === 'allow_once';
  update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? `ran ${command}` : 'Denied' } }] });
}

async function turn(id, whole) {
  const { note, text } = split(whole);
  const state = turns.get(id), s = db[id];
  const say = (sessionUpdate, t) => update(id, { sessionUpdate, content: { type: 'text', text: t } });
  const tool = async (toolCallId, call, done = {}) => {
    update(id, { sessionUpdate: 'tool_call', toolCallId, ...call }); await sleep(60);
    update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: state.stopped ? 'failed' : 'completed', ...done });
  };
  const plan = (n) => update(id, { sessionUpdate: 'plan', entries: ['Edit app.js', 'Create new.txt', 'Run ping'].map((content, i) => ({ content, status: i < n ? 'completed' : i === n ? 'in_progress' : 'pending' })) });
  // While git reads the same file, Windows briefly refuses to write it.
  const write = (path, text, left = 20) => { try { writeFileSync(path, text); } catch (e) { if (!left) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); write(path, text, left - 1); } };
  // In WSL the agent speaks of Linux paths, and this Windows program reaches the same files through the network name.
  const linux = s.cwd.startsWith('/'), at = (name) => (linux ? `${s.cwd}/src/${name}` : `${s.cwd}\\src\\${name}`), here = (path) => (linux ? `\\\\wsl.localhost\\${process.env.AIO_TEST_DISTRO ?? 'Ubuntu-24.04'}${path.replaceAll('/', '\\')}` : path);
  const diff = (path, oldText, newText) => { write(here(path), newText); return [{ type: 'diff', path, oldText, newText }]; };
  say('agent_thought_chunk', 'Thinking about it.');
  update(id, { sessionUpdate: 'usage_update', used: text === 'CONTEXT_FULL' ? 241000 : text === 'CONTEXT_RESET' ? 0 : 52000, size: 262144 }, false);
  await sleep(150);
  // A review's result: two findings, one on a changed line and one far away from any change.
  if (text.startsWith('Review the code changes')) { s.seen = text; say('agent_message_chunk', text.includes('CLEAN') ? 'Nothing.\n```json\n[]\n```' : 'Here you go:\n```json\n[{"file":"src/app.js","line":2,"severity":"high","title":"b is off by one","detail":"It should be **3**."},{"file":"app.js","line":30,"severity":"low","title":"Old line is wrong","detail":""}]\n```'); return 'end_turn'; }
  if (text.includes('QUOTA')) throw new Error('Quota exhausted.');
  if (text.includes('SHOWNOTE')) say('agent_message_chunk', `Note: ${note || 'none'}\n\n`);
  if (text.includes('SERVERS')) say('agent_message_chunk', `Servers: ${s.servers.map((x) => `${x.name} ${x.url ? 'web' : x.env.map((e) => e.name).join('+')}`).join() || 'none'}.\n\n`);
  if (text.includes('WORK')) {
    plan(0);
    await tool(randomUUID(), { title: 'Edit file', kind: 'edit', content: diff(at('app.js'), 'let a = 1;\nlet b = 2;\n', 'let a = 10;\nlet b = 2;\n') });
    plan(1);
    await tool(randomUUID(), { title: 'Write file', kind: 'edit', content: diff(at('new.txt'), undefined, 'one line\n') });
    plan(2);
    const call = randomUUID(), command = 'ping -n 5 127.0.0.1';
    update(id, { sessionUpdate: 'tool_call', toolCallId: call, title: 'Ran ping', kind: 'execute', rawInput: { command } });
    const outcome = await new Promise((r) => { const key = randomUUID(); pending.set(key, r); send({ id: key, method: 'session/request_permission', params: { sessionId: id, toolCall: { toolCallId: call, _meta: { 'cognition.ai/editableCommand': command } }, options: [
      { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'allow_session', name: 'Yes, allow `ping` commands (this session)', kind: 'allow_always' }, { optionId: 'switch_bypass', name: 'Yes, switch to bypass mode', kind: 'allow_always' }, { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }] } }); });
    const allowed = outcome.optionId?.startsWith('allow');
    // A real command, without asking for its window to be hidden: the app has to make sure of that.
    if (allowed) spawnSync('cmd.exe', ['/c', 'ping -n 2 127.0.0.1'], { stdio: 'ignore' });
    await sleep(700);
    update(id, { sessionUpdate: 'tool_call_update', toolCallId: call, status: allowed ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: allowed ? 'Reply from 127.0.0.1' : 'Denied' } }] });
    if (allowed) plan(3);
  }
  for (const [word, name] of [['LOOKUP', 'search_graph'], ['FORGET', 'delete_project']]) if (text.includes(word)) {
    const toolCallId = randomUUID();
    update(id, { sessionUpdate: 'tool_call', toolCallId, title: `Calling ${name} from code-map`, kind: 'other', rawInput: {} });
    const outcome = await new Promise((r) => { const key = randomUUID(); pending.set(key, r); send({ id: key, method: 'session/request_permission', params: { sessionId: id, toolCall: { toolCallId }, options: [{ optionId: 'allow_once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }] } }); });
    update(id, { sessionUpdate: 'tool_call_update', toolCallId, title: `Called ${name} from code-map`, status: outcome.optionId === 'allow_once' ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: '{"file":"many/big.ts"}' } }] });
  }
  if (text.includes('AUTH')) send({ method: '_cognition.ai/mcp/authorizationRequired', params: { serverName: 'example_server', authorizationUrl: 'https://example.com' } });
  // Reads a picture file, and looks at one that comes with the result.
  if (text.includes('INLINE_OUTPUT')) {
    const shot = s.cwd + '\\shot.png';
    for (const content of [
      { type: 'image', data: readFileSync(shot).toString('base64'), mimeType: 'image/png' },
      { type: 'resource_link', uri: 'file:///' + shot.replaceAll('\\', '/'), name: 'Linked image' },
      { type: 'resource', resource: { uri: 'report.txt', text: 'report' } },
    ]) update(id, { sessionUpdate: 'agent_message_chunk', content });
  }
  if (text.includes('PICTURE')) {
    await tool(randomUUID(), { title: 'Read shot.png', kind: 'read', locations: [{ path: `${s.cwd}\\shot.png` }] });
    await tool(randomUUID(), { title: 'Calling screenshot from preview', kind: 'other', content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: readFileSync(`${s.cwd}\\shot.png`).toString('base64') } }] });
    await tool(randomUUID(), { title: 'Read gone.png', kind: 'read', locations: [{ path: `${s.cwd}\\gone.png` }] });
  }
  if (text.includes('MANY')) for (let i = 1; i <= 7; i++) await tool(randomUUID(), { title: 'Write file', kind: 'edit', content: diff(at(`file${i}.${i % 2 ? 'py' : 'md'}`), undefined, 'x\n') });
  // Recorded from Devin 3000.18: with `clientCapabilities.terminal` the app runs the commands, and the answer leaves out what they printed.
  if (text.includes('SHELLS')) {
    const ask = (method, params) => new Promise((r) => { const key = randomUUID(); pending.set(key, r); send({ id: key, method: `terminal/${method}`, params: { sessionId: id, ...params } }); });
    const step = async (command, owner, wait) => {
      const toolCallId = randomUUID(), more = owner ? { _meta: { 'cognition.ai/subagent_context': { parentAgentId: owner } } } : {};
      update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'Ran it', kind: 'execute', rawInput: { command }, ...more });
      const { terminalId } = await ask('create', { command, cwd: s.cwd, outputByteLimit: 120000 }), exit = ask('wait_for_exit', { terminalId });
      if (wait) { const { exitCode } = await exit; await ask('output', { terminalId }); await ask('release', { terminalId }); update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: `Exited with code ${exitCode}` } }], ...more }); }
      // What is left running does not close its step.
    };
    await step('echo printed-here; exit 3', null, true);
    const agentId = randomUUID().slice(0, 8), mark = (status, _meta) => update(id, { sessionUpdate: 'tool_call_update', toolCallId: agentId, status, _meta });
    mark('in_progress', { 'cognition.ai/subagent_started': { agentId, title: 'Serve it', task: 'Start the server.', profile: 'Explore', depth: 1, isBackground: false, model: 'Free' } });
    await step('echo up; sleep 300', agentId, false);
    mark('completed', { 'cognition.ai/subagent_completed': { agentId, success: true, summary: 'It runs.', depth: 1 } });
  }
  // The messages follow recordings of Devin 3000.17.16. sh1 ends by itself, sh2 runs until it is stopped, sh3 cannot be stopped.
  const again = text.includes('LOOP') || text.includes('Command: loop');
  if (text.includes('BACKGROUND') || again) for (const [shell, command, ms] of again ? [[randomUUID().slice(0, 6), 'loop', 100]] : [['sh1', 'npm run build', 2500], ['sh2', 'npm run dev -- --port 5173 --host 127.0.0.1', 0], ...(text.includes('STUBBORN') ? [['sh3', 'stubborn', 0]] : [])]) {
    const toolCallId = randomUUID(), exec = { 'cognition.ai/inferenceToolName': 'exec' };
    const post = (u, keep) => update(id, { sessionUpdate: 'tool_call_update', toolCallId, ...u }, keep);
    update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'Ran npm', kind: 'execute', rawInput: { command, timeout: 0 }, _meta: exec });
    post({ status: 'in_progress', _meta: exec });
    post({ status: 'in_progress', _meta: { ...exec, 'cognition.ai/background': true, 'cognition.ai/backgroundRequested': true, 'cognition.ai/backgroundShellId': shell, 'cognition.ai/backgroundCommand': command } });
    let lines = '';
    const preview = setInterval(() => post({ content: [{ type: 'content', content: { type: 'text', text: (lines += `${command} output\n`) } }], _meta: { 'cognition.ai/terminalPreview': true } }, false), 300);
    const exit = (exit_code) => { clearInterval(preview); shells.delete(shell); post({ status: 'completed', content: [{ type: 'content', content: { type: 'text', text: lines } }], _meta: { ...exec, terminal_exit: { terminal_id: shell, exit_code, signal: null } } }); if (text.includes('WAKE') && shell === 'sh1') setTimeout(() => { say('agent_thought_chunk', 'It exited.'); update(id, { sessionUpdate: 'tool_call', toolCallId: `${toolCallId}-w`, title: 'Read output', kind: 'read' }); update(id, { sessionUpdate: 'tool_call_update', toolCallId: `${toolCallId}-w`, status: 'completed' }); setTimeout(() => say('agent_message_chunk', 'Woke up by myself.'), 600); }, 500); };
    shells.set(shell, exit);
    if (ms) setTimeout(() => exit(2), ms);
  }
  // Recorded from Devin 3000.17.16: it goes on under its old ID, with the message as its task, and answers only in its summary.
  const resumed = text.match(/run_subagent with resume set to (\S+),/)?.[1];
  if (resumed) {
    const message = text.split('\nMessage:\n')[1], mark = (status, _meta) => update(id, { sessionUpdate: 'tool_call_update', toolCallId: resumed, status, _meta });
    update(id, { sessionUpdate: 'tool_call', toolCallId: `${resumed}-again`, title: 'Resumed subagent Count files', rawInput: { title: 'Follow-up', task: message, resume: resumed } });
    mark('in_progress', { 'cognition.ai/subagent_started': { agentId: resumed, title: 'Count files', task: message, profile: 'Explore', depth: 1, isBackground: false, model: 'Subagent Free Default' } });
    await sleep(1500);
    mark('completed', { 'cognition.ai/subagent_completed': { agentId: resumed, success: true, summary: `Helper heard: ${message}`, depth: 1 } });
    update(id, { sessionUpdate: 'tool_call_update', toolCallId: `${resumed}-again`, status: 'completed' });
  }
  if (text.includes('SUBAGENT')) {
    // The messages follow recordings of Devin 3000.17.16.
    const agentId = randomUUID().slice(0, 8), mine = { 'cognition.ai/subagent_context': { parentAgentId: agentId } }, slow = text.includes('ENDLESS');
    const mark = (status, _meta) => update(id, { sessionUpdate: 'tool_call_update', toolCallId: agentId, status, _meta });
    await tool(randomUUID(), { title: 'Ran explore subagent Count files', rawInput: { title: 'Count files' } });
    mark('in_progress', { 'cognition.ai/subagent_started': { agentId, title: 'Count files', task: 'List the files and report how many there are.', profile: 'Explore', depth: 1, isBackground: true, model: 'Subagent Free Default' } });
    update(id, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Helper is thinking.' }, _meta: mine });
    update(id, { sessionUpdate: 'tool_call', toolCallId: `${agentId}-find`, title: 'Find files matching `*`', kind: 'search', _meta: mine });
    update(id, { sessionUpdate: 'tool_call_update', toolCallId: `${agentId}-find`, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'helper-only-output' } }], _meta: mine });
    const finish = (success, summary) => { agents.delete(agentId); mark('completed', { 'cognition.ai/subagent_completed': { agentId, success, summary, depth: 1 } }); };
    if (slow) agents.set(agentId, () => finish(false, 'Canceled.')); else { await sleep(700); finish(true, '**2 files** found.'); }
  }
  const edited = (state.extra.find((x) => EDITED.test(x)) ?? text).match(EDITED);
  if (edited) await run(id, edited[1]);
  for (let i = 0; text.includes('SLOW') && i < 100 && !state.stopped; i++) { say('agent_message_chunk', `${i} `); await sleep(100); }
  if (text.includes('CHOOSE')) {
    const key = randomUUID(), answer = await new Promise((r) => { pending.set(key, r); send({ id: key, method: 'elicitation/create', params: { mode: 'form', sessionId: id, message: 'Two quick questions', requestedSchema: { type: 'object', required: ['db', 'extras'], properties: {
      db: { type: 'string', title: 'Database', description: 'Which database should I use?', oneOf: [{ const: 'pg', title: 'Postgres', description: 'Best for production' }, { const: 'sq', title: 'SQLite', description: 'Nothing to install' }] },
      extras: { type: 'array', title: 'Extras', description: 'What else should I set up?', minItems: 1, items: { anyOf: [{ const: 'auth', title: 'Login' }, { const: 'mail', title: 'Email' }] } }, note: { type: 'string', title: 'Anything else?' } } } } }); });
    say('agent_message_chunk', `Answer: ${JSON.stringify(answer)}`);
    return 'end_turn';
  }
  if (text.includes('ASKME')) { say('agent_message_chunk', 'Two options.\n\nWhich one do you want?'); return 'end_turn'; }
  // CUT n: this answer and the next n-1 are cut off at the token limit.
  if (text.match(/CUT (\d+)/)) s.cut = Number(text.match(/CUT (\d+)/)[1]);
  if (s.cut > 0 && !state.stopped) { s.cut--; say('agent_message_chunk', `piece ${s.cut}`); return 'max_tokens'; }
  if (!state.stopped) say('agent_message_chunk', `**Echo:** ${text}${state.extra.map((x) => ` + ${x}`).join('')}`);
  return state.stopped ? 'cancelled' : 'end_turn';
}

const handlers = {
  initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'fake' } }),
  // Like the real Devin, empty sessions are gone when the process ends.
  'session/new': async ({ cwd, mcpServers = [] }) => {
    await sleep(slow());
    const id = `fake-${randomUUID().slice(0, 8)}`, o = { mode: 'accept-edits', model: 'adaptive', thought_level: 'medium', speed: 'standard' };
    empty.set(id, { cwd, title: '', o, log: [], at: new Date().toISOString(), servers: mcpServers });
    send({ method: 'session/update', params: { sessionId: id, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Force conversation compaction' }, { name: 'plan', description: 'Switch to Plan mode' }] } } });
    return { sessionId: id, configOptions: options(o) };
  },
  'session/list': ({ cursor }) => {
    const all = Object.entries(db), at = Number(cursor ?? 0);
    return { sessions: all.slice(at, at + 2).map(([sessionId, s]) => ({ sessionId, cwd: s.cwd, additionalDirectories: s.dirs ?? [], title: s.title, updatedAt: s.at, _meta: { 'cognition.ai/hasUserMessages': true } })), ...(at + 2 < all.length ? { nextCursor: String(at + 2) } : {}) };
  },
  'session/load': async ({ sessionId, additionalDirectories, mcpServers = [] }) => {
    const s = db[sessionId];
    if (!s) throw new Error('Session not found');
    await sleep(slow());
    s.dirs = additionalDirectories ?? [];
    s.servers = mcpServers;
    for (const u of s.log) update(sessionId, u, false);
    tellSteps(sessionId);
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
  '_cognition.ai/subagent/cancel': ({ agentId }) => { agents.get(agentId)?.(); return {}; },
  '_cognition.ai/mcp/listServers': () => ({ servers }),
  '_cognition.ai/mcp/listTools': ({ serverId }) => ({ serverId, tools: [{ name: 'read_all', title: 'Read all', description: 'Reads everything' }, { name: 'delete_all', title: 'Delete all', description: 'Deletes everything' }] }),
  '_cognition.ai/mcp/toggleTool': ({ serverId, toolName, sourcePath }) => { if (!sourcePath) throw new Error('missing field `sourcePath`'); const c = servers.find((x) => x.serverId === serverId); c.disabledTools = c.disabledTools.includes(toolName) ? c.disabledTools.filter((x) => x !== toolName) : [...c.disabledTools, toolName]; return {}; },
  '_cognition.ai/revert/listSteps': ({ sessionId }) => ({ steps: steps(db[sessionId]) }),
  '_cognition.ai/revert/preview': ({ sessionId, stepId }) => ({ fileActions: undo(db[sessionId], stepId).map((c) => ({ path: c.path, kind: c.oldText === undefined ? { type: 'delete' } : { type: 'restore', originalContent: c.oldText }, diffStats: { insertions: 0, deletions: 1 } })), irreversibleWarnings: [{ toolName: 'exec', description: 'ping -n 5 127.0.0.1' }], conflicts: [] }),
  '_cognition.ai/revert/execute': ({ sessionId, stepId }) => {
    const s = db[sessionId], outcomes = undo(s, stepId).map((c) => { if (c.oldText === undefined) rmSync(c.path, { force: true }); else writeFileSync(c.path, c.oldText); return { status: 'success', path: c.path }; });
    s.log = s.log.slice(0, cutAt(s, stepId)); save(); tellSteps(sessionId);
    return { forkedSessionId: sessionId, outcomes };
  },
  '_cognition.ai/revert/forkFromStep': ({ sessionId, stepId }) => {
    const s = db[sessionId], all = steps(s), next = all[all.findIndex((x) => x.stepId === stepId) + 1], id = `fork-${randomUUID().slice(0, 8)}`;
    db[id] = { ...structuredClone(s), log: structuredClone(next ? s.log.slice(0, cutAt(s, next.stepId)) : s.log) }; save();
    return { forkedSessionId: id };
  },
  'session/cancel': ({ sessionId }) => { const t = turns.get(sessionId); if (t) t.stopped = true; },
  'session/prompt': async ({ sessionId, prompt, _meta }) => {
    const first = prompt[0]?.text ?? '', instant = (text, more = {}) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, _meta: { 'cognition.ai/instant': true, ...more } }, false);
    if (_meta?.['cognition.ai/chain'] === 'side') {
      await sleep(200);
      for (const [sessionUpdate, text] of [['agent_thought_chunk', 'Side thought'], ['agent_message_chunk', `Side answer: ${first}`]]) send({ method: 'session/update', params: { sessionId, update: { sessionUpdate, content: { type: 'text', text } }, _meta: { 'cognition.ai/chain': 'side' } } });
      return { stopReason: 'end_turn' };
    }
    const here = db[sessionId] ?? empty.get(sessionId);
    if (first.startsWith('/add-dir ')) { here.dirs = [...(here.dirs ?? []), first.slice(9)]; save(); instant(`Added workspace directory: ${first.slice(9)}`); return { stopReason: 'end_turn' }; }
    if (first.startsWith('/undo-add-dir ')) { here.dirs = (here.dirs ?? []).filter((x) => x !== first.slice(14)); save(); instant('Removed workspace directory'); return { stopReason: 'end_turn' }; }
    if (first === '/context' || first === '/session-stats') await sleep(300);
    // Like the real Devin: the answer to /context carries no `instant` mark, and subagents are reported first.
    const context = (_meta) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '**Context Usage**' }, _meta });
    if (first === '/context') { context({ 'cognition.ai/contextUsage': { modelLabel: 'Helper', totalTokens: 1, maxTokens: 2, sections: [] }, 'cognition.ai/subagent_context': { parentAgentId: 'x' } }); context({ 'cognition.ai/contextUsage': { modelLabel: 'SWE-2.1', totalTokens: 15600, maxTokens: 262100, sections: [{ kind: 'systemPrompt', tokens: 7400 }, { kind: 'tools', tokens: 7800 }, { kind: 'messages', tokens: 400 }] } }); return { stopReason: 'end_turn' }; }
    if (first === '/session-stats') { instant('**Token Usage**', { 'cognition.ai/sessionStats': { requests: [[22000, 800, 0], [953, 60, 0.0123]].map(([a, b, tokenCostUsd]) => ({ tokenCostUsd, responseDimensions: [['input_tokens', a], ['output_tokens', b]].map(([uid, value]) => ({ uid, kind: { type: 'cumulativeMetric', value } })) })) } }); return { stopReason: 'end_turn' }; }
    if (empty.has(sessionId)) { db[sessionId] = empty.get(sessionId); empty.delete(sessionId); }
    const s = db[sessionId], text = prompt.map((b) => (b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : `[${decodeURIComponent(b.uri)}]`)).join(' ');
    const meta = { 'cognition.ai/clientMessageId': randomUUID() };
    s.title ||= text.slice(0, 40); s.at = new Date().toISOString();
    for (const content of prompt) s.log.push({ sessionUpdate: 'user_message_chunk', content, _meta: meta });
    save();
    tellSteps(sessionId);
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
