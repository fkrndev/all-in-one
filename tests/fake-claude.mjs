// A stand-in for Claude Code to try the app without using any quota. Its messages follow the official definitions
// `@anthropic-ai/claude-agent-sdk` 0.3.357. Run it through `AIO_CLAUDE=...\tests\fake-claude.cmd`.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

// Connectors: what was asked for is written to FAKE_MCP_LOG instead of being installed.
if (process.env.FAKE_MCP_LOG && process.argv[2] === 'mcp' && ['add', 'add-json', 'remove', 'login'].includes(process.argv[3])) {
  const args = process.argv.slice(2), input = args.includes('-') ? readFileSync(0, 'utf8') : null;
  appendFileSync(process.env.FAKE_MCP_LOG, `${JSON.stringify({ agent: 'claude', args, input, secret: process.env.MCP_CLIENT_SECRET })}\n`);
  process.exit();
}
if (process.env.FAKE_MCP_LOG && process.argv[2] === 'plugin') {
  const log = process.env.FAKE_MCP_LOG, args = process.argv.slice(2), done = (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []).map((x) => JSON.parse(x).args.join(' ')), have = done.findLastIndex((x) => x.startsWith('plugin install')) > done.findLastIndex((x) => x.startsWith('plugin uninstall'));
  if (args[1] === 'list') console.log(JSON.stringify({ installed: have ? [{ id: 'rare@shop', version: '1.0', scope: 'user', enabled: true }] : [], available: [{ pluginId: 'rare@shop', name: 'rare', description: 'Make map', marketplaceName: 'shop', installCount: 3 }, { pluginId: 'popular@shop', name: 'popular', description: 'Many used', marketplaceName: 'shop', installCount: 900 }] }));
  else appendFileSync(log, `${JSON.stringify({ args })}\n`);
  process.exit();
}
const args = process.argv.slice(2), option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const file = process.env.FAKE_CLAUDE_STATE ?? `${tmpdir()}/fake-claude.json`, known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const versionFile = `${file}.version`, version = existsSync(versionFile) ? readFileSync(versionFile, 'utf8') : '2.1.300';
if (args[0] === '--version') { console.log(`${version} (Claude Code)`); process.exit(); }
if (args[0] === 'update') { console.log(`Current version: ${version}\nClaude Code is up to date (${version})`); process.exit(); }
// Every added account has a folder, and with it a sign-in of its own.
const place = /claude-accounts[\\/]([\w-]+)$/.exec(process.env.CLAUDE_CONFIG_DIR ?? '')?.[1];
if (args[0] === 'auth' && place) {
  const mine = `${file}.${place}`;
  if (args[1] === 'login') { writeFileSync(mine, 'second@example.com'); console.log('Login successful.'); }
  else if (args[1] === 'logout') rmSync(mine, { force: true });
  else console.log(JSON.stringify(existsSync(mine) ? { loggedIn: true, authMethod: 'claude.ai', email: readFileSync(mine, 'utf8'), subscriptionType: 'max' } : { loggedIn: false, authMethod: 'none' }));
  process.exit();
}
if (args[0] === 'auth') {
  if (args[1] === 'logout') { known.account = null; writeFileSync(file, JSON.stringify(known)); }
  else if (args[1] === 'login') { known.account = 'added@example.com'; writeFileSync(file, JSON.stringify(known)); console.log('Login successful.'); }
  else if (process.env.ANTHROPIC_API_KEY) console.log(JSON.stringify({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }));
  else if (known.account === null) { console.log(JSON.stringify({ loggedIn: false, authMethod: 'none' })); process.exit(1); }
  else console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: known.account ?? 'test@example.com', subscriptionType: 'pro' }));
  process.exit();
}
const forked = args.includes('--fork-session'), session = forked ? option('--session-id') : option('--resume') ?? option('--session-id');
if (option('--resume') && !known[option('--resume')]) { console.error(`No conversation found with session ID: ${session}`); process.exit(1); }

const levels = ['low', 'medium', 'high', 'xhigh', 'max'], cwd = process.cwd();
const models = [['default', 'Default (recommended)', 'Opus 5.6 · $4/$20 per Mtok'], ['opus', 'Opus', 'Opus 5.6'], ['fable', 'Fable', 'Fable 5.2 · $8/$40 per Mtok'], ['sonnet', 'Sonnet', 'Sonnet 5.6 · $2/$10 per Mtok'], ['haiku', 'Haiku', 'Haiku 5.5']]
  .map(([value, displayName, description]) => ({ value, displayName, description, supportsEffort: true, supportedEffortLevels: levels }));
const config = option('--mcp-config') ? JSON.parse(readFileSync(option('--mcp-config'), 'utf8')).mcpServers : {};
// Like the real one: the conversation's memory is cut at `--resume-session-at`, and files are backed up per message.
const past = known[option('--resume')] ?? {}, cut = (past.turns ?? []).findIndex((x) => x.leaf === option('--resume-session-at'));
const memory = { turns: (past.turns ?? []).slice(0, option('--resume-session-at') ? cut + 1 : undefined), backups: past.backups ?? {} };
const state = { account: place ? 'second' : 'usual', map: Object.keys(config).join(), allowed: (option('--allowedTools') ?? '').split(',').filter(Boolean).length, key: Boolean(process.env.ANTHROPIC_API_KEY), model: option('--model') ?? 'default', effort: option('--effort') ?? 'default', mode: option('--permission-mode') ?? 'default', cost: 0, folders: args.flatMap((a, i) => (a === '--add-dir' ? [args[i + 1]] : [])) };
const servers = [{ name: 'example_server', status: 'connected', config: { type: 'stdio', command: 'cmd', args: ['/c', 'x'] }, tools: [{ name: 'read_all', description: 'Reads everything' }] }, { name: 'needs_login', status: 'needs-auth', config: { type: 'http', url: 'https://example.com/mcp' } }];

let leaf = null, message = null;
const send = (m) => { const uuid = randomUUID(); if ((m.type === 'assistant' || m.type === 'user') && !m.parent_tool_use_id) leaf = uuid; process.stdout.write(`${JSON.stringify({ ...m, session_id: session, uuid })}\n`); };
const keep = (path) => { const b = (memory.backups[message] ??= {}); if (!(path in b)) b[path] = existsSync(path) ? readFileSync(path, 'utf8') : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waiting = new Map();
const request = (body) => new Promise((resolve) => { const id = randomUUID(); waiting.set(id, resolve); process.stdout.write(`${JSON.stringify({ type: 'control_request', request_id: id, request: body })}\n`); });
let turn = null, shownNote = '', said = '';

const usage = { input_tokens: 3000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 0, output_tokens: 100 };
const assistant = (content, parent = null, id = randomUUID()) => send({ type: 'assistant', parent_tool_use_id: parent, message: { id, role: 'assistant', content, usage } });
async function say(text, thinking) {
  const id = randomUUID(), event = (e) => send({ type: 'stream_event', parent_tool_use_id: null, event: e });
  event({ type: 'message_start', message: { id } });
  if (thinking) { event({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking } }); assistant([{ type: 'thinking', thinking }], null, id); }
  for (const part of text.match(/[^]{1,12}/g)) { event({ type: 'content_block_delta', delta: { type: 'text_delta', text: part } }); await sleep(10); }
  assistant([{ type: 'text', text }], null, id);
}
const result = (id, content, extra, { parent = null, failed = false } = {}) => send({ type: 'user', parent_tool_use_id: parent, tool_use_result: extra, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: failed }] } });

/** Subagents: task ID to the ID of their step. */
const tasks = new Map();
/** Uses one tool; `ask` means asking for permission first. */
async function use(name, input, { ask = false, parent = null, done = () => ['ok', {}] } = {}) {
  const id = `toolu_${randomUUID().slice(0, 8)}`;
  assistant([{ type: 'tool_use', id, name, input }], parent);
  if (ask && state.mode !== 'bypassPermissions') {
    const reply = await request({ subtype: 'can_use_tool', tool_name: name, tool_use_id: id, input, permission_suggestions: input.command ? [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: name, ruleContent: `${input.command.split(' ')[0]} *` }] }] : [] });
    if (reply.behavior === 'deny') { result(id, reply.message, null, { parent, failed: true }); if (reply.interrupt) turn.stopped = true; return null; }
    Object.assign(input, reply.updatedInput);
    if (reply.updatedPermissions) state.remembered = true;
  }
  await sleep(50);
  const [text, extra] = done(input, id);
  result(id, text, extra, { parent });
  return input;
}

const end = (more = {}) => { memory.turns.push({ leaf, text: said }); known[session] = memory; writeFileSync(file, JSON.stringify(known)); state.cost += 0.0123; send({ type: 'result', subtype: 'success', is_error: false, result: '', stop_reason: 'end_turn', total_cost_usd: state.cost, queued_turn_count: 0, modelUsage: { [state.model]: { inputTokens: 3000, outputTokens: 100, cacheReadInputTokens: 20000, cacheCreationInputTokens: 0, contextWindow: 1000000 } }, ...more }); if (args.includes('--prompt-suggestions=true') && said.includes('SARAN')) send({ type: 'prompt_suggestion', suggestion: 'run tests' }); };

async function answer(text) {
  known[session] = memory; writeFileSync(file, JSON.stringify(known));
  if (text.includes('MEMORY')) shownNote += ` Memory: ${memory.turns.map((x) => x.text).join(',') || 'empty'}.`;
  if (text.includes('LOGIN')) return end({ is_error: true, result: 'Not logged in · Please run /login' });
  if (text.includes('NEARLY')) send({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: text.includes('MORE') ? 0.95 : 0.92, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } });
  if (text.includes('LIMIT')) {
    send({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
    return end({ is_error: true, result: "You've hit your session limit" });
  }
  if (text.includes('WORK')) {
    const path = `${cwd}\\src\\app.js`, before = readFileSync(path, 'utf8'), after = before.replace('a = 1;', 'a = 10;');
    await use('TodoWrite', { todos: [{ content: 'Edit app.js', status: 'in_progress', activeForm: 'Editing' }, { content: 'Run ping', status: 'pending', activeForm: 'Running' }] });
    await use('Edit', { file_path: path, old_string: 'a = 1;', new_string: 'a = 10;' }, { done: () => { keep(path); writeFileSync(path, after); return ['updated', { originalFile: before }]; } });
    await use('Write', { file_path: `${cwd}\\src\\new.txt`, content: 'one line\n' }, { done: () => { keep(`${cwd}\\src\\new.txt`); writeFileSync(`${cwd}\\src\\new.txt`, 'one line\n'); return ['created', { type: 'create', originalFile: null }]; } });
    await use('Bash', { command: 'ping -n 5 127.0.0.1', description: 'Ping' }, { ask: true, done: (i) => [`ran ${i.command}`, {}] });
    await use('TodoWrite', { todos: [{ content: 'Edit app.js', status: 'completed', activeForm: 'x' }, { content: 'Run ping', status: 'completed', activeForm: 'x' }] });
  }
  if (text.includes('CHOOSE')) {
    const input = { questions: [{ question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'Postgres', description: 'Solid' }, { label: 'SQLite', description: 'Small' }] }] };
    const reply = await request({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'q', input });
    if (reply.interrupt) turn.stopped = true; else await say(`Answer: ${JSON.stringify(reply.updatedInput?.answers ?? reply.message)}`);
  }
  if (text.includes('PROPOSE')) { const ok = await use('ExitPlanMode', { plan: '# Plan\n\n- step one' }, { ask: true }); if (ok) { state.mode = 'acceptEdits'; send({ type: 'system', subtype: 'status', status: null, permissionMode: state.mode }); } }
  // Recorded from Claude Code 2.1: a subagent that was done goes on under its old step, but its task then names the message that woke it.
  const to = text.match(/with SendMessage to (\S+),/)?.[1];
  if (to && !text.includes('IGNORE')) {
    const message = text.split('\nMessage:\n')[1], old = tasks.get(to);
    await use('SendMessage', { to, message }, { done: (_, id) => {
      send({ type: 'system', subtype: 'task_started', task_id: to, tool_use_id: id, is_backgrounded: true, task_type: 'local_agent' });
      setTimeout(() => { assistant([{ type: 'text', text: `Helper heard: ${message}` }], old); send({ type: 'system', subtype: 'task_notification', task_id: to, tool_use_id: id, status: 'completed', summary: `Helper heard: ${message}` }); }, 2500);
      return ['{"success":true}', { success: true, resumedAgentId: to }];
    } });
  }
  if (text.includes('SUBAGENT')) {
    const id = `toolu_${randomUUID().slice(0, 8)}`, task = randomUUID().slice(0, 8);
    tasks.set(task, id);
    assistant([{ type: 'tool_use', id, name: 'Agent', input: { description: 'Count files', prompt: 'Count the files here.', subagent_type: 'Explore' } }]);
    send({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: id, is_backgrounded: false, task_type: 'local_agent' });
    assistant([{ type: 'text', text: 'Helper is thinking.' }], id);
    await use('Glob', { pattern: '*' }, { parent: id, done: () => ['helper-only-output', {}] });
    // Recorded from Claude Code 2.1: the result of a subagent's step carries no details, only `task_started` tells of the background.
    if (text.includes('NESTED')) {
      const run = `toolu_${randomUUID().slice(0, 8)}`;
      assistant([{ type: 'tool_use', id: run, name: 'Bash', input: { command: 'npm run nested', run_in_background: true } }], id);
      send({ type: 'system', subtype: 'task_started', task_id: 'n1', tool_use_id: run, is_backgrounded: true, task_type: 'local_bash' });
      setTimeout(() => send({ type: 'system', subtype: 'task_notification', task_id: 'n1', tool_use_id: run, status: 'failed', summary: 'nested output' }), 3000);
    }
    result(id, [{ type: 'text', text: '[Subagent hand-back] internal note\n  **2 files** found.' }], { status: 'completed', content: [{ type: 'text', text: '**2 files** found.' }] });
  }
  if (text.includes('STEPS')) await use('mcp__app__set_steps', { intro: 'I fix the kiwi.', steps: [{ text: 'Read it', status: 'completed' }, { text: 'Write it', status: 'in_progress' }, { text: 'Test it', status: 'pending' }] });
  if (text.includes('BACKGROUND')) {
    await use('Bash', { command: 'npm run build', run_in_background: true }, { done: (_, id) => {
      setTimeout(async () => {
        send({ type: 'system', subtype: 'task_notification', task_id: 'b1', tool_use_id: id, status: 'completed', output_file: 'x', summary: 'Command "npm run build" completed (exit code 0)' });
        turn = { stopped: false };
        await say('The build finished on its own.');
        end(); turn = null;
      }, 2500);
      return ['Command running in background with ID: b1', { backgroundTaskId: 'b1' }];
    } });
  }
  if (text.includes('CHART')) await use('mcp__app__show_chart', { kind: 'line', title: 'Kept chart', labels: ['a', 'b', 'c'], series: [{ name: 'x', values: [1, 4, 2] }] }, { done: () => ['The user sees it in the conversation.'] });
  for (let i = 0; text.includes('SLOW') && i < 100 && !turn.stopped; i++) { await say(`${i} `); await sleep(80); }
  if (turn.stopped) return end({ subtype: 'error_during_execution', is_error: true, errors: [] });
  // The call assistant: told once what to do, then asked for words.
  if (text.startsWith('You help me during a live conversation')) { await say(text.includes('Five years of React') ? 'ready' : 'no CV'); return end(); }
  if (/^(Them|Me|\(nothing new)/.test(text)) { await say(/shorter/.test(text) ? 'Q: Rilis hari Kamis?\nA: Thursday is fine.\nT: Kamis bisa.' : `Q: Rilis hari Kamis?\nA: Yes, Thursday works well for me. I heard ${text.split('\n').filter((x) => x.startsWith('Them')).length} of them.\nT: Ya, Kamis cocok untuk saya.`, 'Quick.'); return end(); }
  await say(`**Claude echo:** ${text}${shownNote}`, 'Thinking about it.');
  end();
}

const controls = {
  initialize: () => ({ models, commands: [{ name: 'compact', description: 'Summarize the conversation', argumentHint: '' }, { name: 'review', description: 'Review the changes', argumentHint: '<pr>' }], account: { tokenSource: 'claude.ai' } }),
  set_model: ({ model }) => { state.model = model ?? 'default'; return { model: state.model }; },
  set_permission_mode: ({ mode }) => { state.mode = mode; return { mode }; },
  apply_flag_settings: ({ settings }) => { state.effort = settings.effortLevel ?? 'default'; },
  interrupt: () => { if (turn) turn.stopped = true; for (const [id, resolve] of waiting) { waiting.delete(id); resolve({ behavior: 'deny', message: 'stopped', interrupt: true }); } return { still_queued: [] }; },
  get_context_usage: () => ({ model: 'claude-opus-5-6', totalTokens: 26675, maxTokens: 1000000, categories: [{ name: 'System prompt', tokens: 2669, kind: 'used' }, { name: 'Messages', tokens: 1188, kind: 'used' }, { name: 'Free space', tokens: 940325, kind: 'free' }] }),
  get_usage: () => ({ rate_limits: { limits: [{ kind: 'session', group: 'session', percent: 23, resets_at: new Date(Date.now() + 7200_000).toISOString() }, { kind: 'weekly_all', group: 'weekly', percent: 41, resets_at: new Date(Date.now() + 4 * 86400_000).toISOString() }] }, session: { total_cost_usd: state.cost, model_usage: { [state.model]: { inputTokens: 3000, outputTokens: 860, cacheReadInputTokens: 20000, cacheCreationInputTokens: 0 } } } }),
  mcp_status: () => ({ mcpServers: servers }),
  side_question: ({ question, history = [] }) => ({ response: question.includes('EMPTY') ? null : `Aside: ${question.slice(0, 40)} (${history.length} before)`, synthetic: false }),
  mcp_toggle: ({ serverName, enabled }) => { servers.find((x) => x.name === serverName).status = enabled ? 'connected' : 'disabled'; },
  mcp_reconnect: ({ serverName }) => { servers.find((x) => x.name === serverName).status = 'connected'; },
  rewind_files: ({ user_message_id, dry_run }) => {
    const at = Object.keys(memory.backups).indexOf(user_message_id), files = {};
    if (at >= 0) for (const b of Object.values(memory.backups).slice(at).reverse()) Object.assign(files, b);
    if (!dry_run) for (const [path, text] of Object.entries(files)) if (text === null) rmSync(path, { force: true }); else writeFileSync(path, text);
    return { canRewind: true, filesChanged: Object.keys(files), insertions: 0, deletions: 0 };
  },
  rename_session: () => {}, stop_task: () => {},
};

createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_response') { waiting.get(m.response.request_id)?.(m.response.response); waiting.delete(m.response.request_id); return; }
  if (m.type === 'control_request') {
    // How long starting takes, for tests of waiting.
    if (m.request.subtype === 'initialize' && existsSync(`${process.env.FAKE_CLAUDE_STATE}.slow`)) await new Promise((r) => setTimeout(r, Number(readFileSync(`${process.env.FAKE_CLAUDE_STATE}.slow`, 'utf8'))));
    const response = controls[m.request.subtype] ? { subtype: 'success', response: controls[m.request.subtype](m.request) } : { subtype: 'error', error: `Unsupported: ${m.request.subtype}` };
    process.stdout.write(`${JSON.stringify({ type: 'control_response', response: { ...response, request_id: m.request_id } })}\n`);
    return;
  }
  const text = m.message.content.map((c) => c.text ?? `[${c.type}]`).join(' ');
  // STATE reports the settings this process really uses.
  const [, note = '', plain = text] = text.match(/^(<handoff id=[^]*?<\/handoff>)\s*([^]*)$/) ?? [];
  shownNote = /SHOWNOTE|^Continue where/.test(plain) ? ` Note: ${note || 'none'}` : '';
  if (plain === 'RESET_CLAUDE') send({ type: 'system', subtype: 'compact_boundary' });
  if (plain === 'CHECK_CLAUDE' && note.includes('Session checkpoint') && note.includes('jangan rilis zebra')) shownNote += ' checkpoint-claude-ok';
  const seen = plain.includes('STATE') ? `${plain} ${JSON.stringify(state)}` : plain;
  if (turn) { turn.extra = true; await say(`also: ${text}`); return; }
  turn = { stopped: false };
  message = m.uuid; said = plain.split(' ')[0];
  await answer(seen);
  turn = null;
}).on('close', () => process.exit());
