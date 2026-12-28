// A stand-in for `codex app-server`, so that no quota is used. The messages follow recordings of Codex 0.180. Run it through `AIO_CODEX=...\tests\fake-codex.cmd`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

if (process.argv[2] === '--version') { console.log('codex-cli 0.180.0'); process.exit(); }
const file = process.env.FAKE_CODEX_STATE, store = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, keep = () => writeFileSync(file, JSON.stringify(store));
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), tell = (method, params) => send({ method, params }), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pending = new Map(), turns = new Map();
let asked = 0;
const ask = (method, params) => new Promise((r) => { const id = asked++; pending.set(id, r); send({ id, method, params }); });
const models = [{ id: 'gpt-big-astra', displayName: 'GPT-Big', description: 'The best', isDefault: true, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }, { reasoningEffort: 'high', description: 'Deep' }], defaultReasoningEffort: 'low' }, { id: 'gpt-small-luna', displayName: 'GPT-Small', description: 'Cheap', isDefault: false, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }], defaultReasoningEffort: 'low' }];

async function run(threadId, turn, whole, params) {
  // Words in a handover note are no orders.
  const text = whole.replace(/^<handoff id=[^]*?<\/handoff>\s*/, '');
  const at = { threadId, turnId: turn.id }, item = (when, x) => tell(`item/${when}`, { ...at, item: x }), end = (status, error = null) => { turns.delete(threadId); tell('turn/completed', { threadId, turn: { id: turn.id, items: [], status, error } }); };
  const say = (words) => { const id = `msg_${randomUUID()}`; item('started', { type: 'agentMessage', id, text: '' }); for (const part of words.match(/.{1,12}/gs)) tell('item/agentMessage/delta', { ...at, itemId: id, delta: part }); item('completed', { type: 'agentMessage', id, text: words }); };
  tell('turn/started', { threadId, turn: { id: turn.id, items: [], status: 'inProgress' } });
  if (text === 'RESET_CODEX') tell('thread/compacted', { threadId });
  if (text === 'CHECK_CODEX' && whole.includes('Session checkpoint') && whole.includes('jangan rilis zebra')) say('checkpoint-codex-ok');
  if (text.includes('BROKEN')) return end('failed', { message: 'You have hit your usage limit.' });
  if (text.includes('SHELL')) {
    const id = `exec-${randomUUID()}`, command = { type: 'commandExecution', id, command: '"powershell.exe" -Command \'echo hello; exit 3\'', commandActions: [{ type: 'unknown', command: 'echo hello; exit 3' }], status: 'inProgress', aggregatedOutput: null, exitCode: null };
    item('started', command);
    const { decision } = await ask('item/commandExecution/requestApproval', { ...at, itemId: id, reason: 'Needs to run outside', command: command.command, commandActions: command.commandActions });
    if (!decision.startsWith('accept')) item('completed', { ...command, status: 'declined' });
    else { tell('item/commandExecution/outputDelta', { ...at, itemId: id, delta: 'hello' }); item('completed', { ...command, status: 'failed', aggregatedOutput: 'hello\r\n', exitCode: 3 }); }
  }
  if (text.includes('EDIT')) {
    const path = `${store[threadId].cwd}\\src\\app.js`, change = { type: 'fileChange', id: `edit-${randomUUID()}`, changes: [{ path, kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n let a = 1;\n-let b = 2;\n+let b = 3;\n' }] };
    item('started', { ...change, status: 'inProgress' }); writeFileSync(path, 'let a = 1;\nlet b = 3;\n'); item('completed', { ...change, status: 'completed' });
  }
  if (text.includes('PLAN')) tell('turn/plan/updated', { ...at, explanation: 'Two steps', plan: [{ step: 'Look around', status: 'completed' }, { step: 'Change it', status: 'inProgress' }] });
  if (text.includes('HELPER')) {
    const kid = randomUUID();
    item('completed', { type: 'subAgentActivity', id: randomUUID(), kind: 'started', agentThreadId: kid, agentPath: '/root/count_files', model: 'gpt-small-luna' });
    tell('item/completed', { threadId: kid, turnId: 'k', item: { type: 'agentMessage', id: 'k1', text: 'counting' } });
    tell('turn/completed', { threadId: kid, turn: { id: 'k', status: 'completed', items: [{ type: 'agentMessage', text: '2 files' }], error: null } });
  }
  if (text.includes('CHOOSE')) { const { answers } = await ask('item/tool/requestUserInput', { ...at, itemId: 'q', isBlocking: true, questions: [{ id: 'db', header: 'Database', question: 'Which database?', isOther: true, isSecret: false, options: [{ label: 'Postgres', description: 'Big' }, { label: 'SQLite', description: 'Small' }] }] }); say(`You chose ${answers.db.answers.join()}`); }
  for (let i = 0; text.includes('SLOW') && i < 100 && !turn.stopped; i++) await sleep(80);
  if (turn.stopped) return end('interrupted');
  say(`**Codex echo:** ${text}${turn.extra ? ` + ${turn.extra}` : ''}${text.includes('STATE') ? ` ${JSON.stringify({ model: params.model, effort: params.effort, approval: params.approvalPolicy, sandbox: params.sandboxPolicy?.type })}` : ''}`);
  tell('thread/tokenUsage/updated', { ...at, tokenUsage: { last: { totalTokens: 5000 }, total: { totalTokens: 9000 }, modelContextWindow: 200000 } });
  tell('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 } } });
  store[threadId].turns.push(turn.id); keep();
  end('completed');
}

const words = (input) => input.map((x) => x.text ?? `[${x.type}]`).join(' ');
const methods = {
  initialize: () => ({ userAgent: 'fake' }), 'model/list': () => ({ data: models }), 'mcpServerStatus/list': () => ({ data: [{ name: 'files', tools: { look: { description: 'Looks' } }, authStatus: 'unsupported' }] }),
  'account/read': () => ({ account: { type: 'chatgpt', email: 'codex@example.com', planType: 'plus' } }), 'account/rateLimits/read': () => ({ rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: null }, secondary: null } }),
  'thread/start': (p) => { const id = randomUUID(); store[id] = { cwd: p.cwd, turns: [], config: Object.keys(p.config ?? {}) }; keep(); return { thread: { id } }; },
  'thread/resume': (p) => { if (!store[p.threadId]) throw new Error('no rollout found'); return { thread: { id: p.threadId } }; },
  'thread/fork': (p) => { const id = randomUUID(), old = store[p.threadId]; store[id] = { ...old, turns: p.lastTurnId ? old.turns.slice(0, old.turns.indexOf(p.lastTurnId) + 1) : [...old.turns] }; keep(); return { thread: { id } }; },
  'thread/revert': (p) => { const t = store[p.threadId]; if (!t.turns.includes(p.beforeTurnId)) throw new Error('unknown turn'); t.turns = t.turns.slice(0, t.turns.indexOf(p.beforeTurnId)); keep(); return {}; },
  'thread/delete': (p) => { delete store[p.threadId]; keep(); return {}; }, 'thread/name/set': () => ({}), 'thread/unsubscribe': () => ({}),
  'turn/start': (p) => { const turn = { id: randomUUID() }; store[p.threadId].told = `${store[p.threadId].told ?? ''}\n${words(p.input)}`; keep(); turns.set(p.threadId, turn); setTimeout(() => run(p.threadId, turn, words(p.input), p), 20); return { turn: { id: turn.id } }; },
  'thread/inject_items': (p) => { store[p.threadId].told = `${store[p.threadId].told ?? ''}\n${p.items.map((x) => `${x.role}: ${x.content[0].text}`).join('\n')}`; keep(); return {}; },
  'turn/steer': (p) => { const turn = turns.get(p.threadId); if (turn?.id !== p.expectedTurnId) throw new Error('no active turn'); turn.extra = words(p.input); return { turnId: turn.id }; },
  'turn/interrupt': (p) => { const turn = turns.get(p.threadId); if (turn) turn.stopped = true; return {}; },
};
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.method) { pending.get(m.id)?.(m.result ?? { decision: 'cancel' }); pending.delete(m.id); return; }
  if (m.id === undefined) return;
  try { if (!methods[m.method]) throw new Error(`Unsupported: ${m.method}`); send({ id: m.id, result: methods[m.method](m.params ?? {}) }); } catch (e) { send({ id: m.id, error: { code: -32600, message: e.message } }); }
}).on('close', () => process.exit());
