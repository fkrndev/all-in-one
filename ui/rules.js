// Halaman Permissions dan Hooks: aturan yang berlaku untuk agent ini, dari berkas pengaturannya sendiri.
import { el } from './render.js';
import { icon } from './icons.js';
import { form, confirmAction } from './ui.js';
import { agents } from './agents.js';

const { invoke } = window.__TAURI__?.core ?? {};
const WHERE = { user: 'All projects', project: 'This project', local: 'This project, only you' };
const DECISION = { allow: ['Always allow', 'Runs without asking you.'], ask: ['Always ask', 'Asks you first, also in modes that would not ask.'], deny: ['Never allow', 'Blocked in every mode. This wins over the lists above.'] };
const WHAT = { command: ['Commands that start with', 'npm run'], read: ['Reading files', 'src/**'], edit: ['Changing files', '.env*'], site: ['Opening a website', 'example.com'], tool: ['A connector’s tool', 'mcp__github__*'] };

/** Isian formulir menjadi aturan dalam bahasa agent-nya. */
export function ruleFor(agent, what, value) {
  const v = value.trim(), devin = agent === 'devin';
  if (what === 'command') return devin ? [`Exec(${v})`] : [`Bash(${v}:*)`, `PowerShell(${v}:*)`];
  if (what === 'read') return [`Read(${v})`];
  if (what === 'edit') return [devin ? `Write(${v})` : `Edit(${v})`];
  if (what === 'site') { const host = v.replace(/^https?:\/\//, '').replace(/\/.*$/, ''); return [devin ? `Fetch(domain:${host})` : `WebFetch(domain:${host})`]; }
  return [v];
}

/** Arti sebuah aturan dalam kata biasa; kosong kalau bentuknya tidak dikenali. */
export function meaning(rule) {
  const [, name, inside] = rule.match(/^(\w+)\(([^]*)\)$/) ?? [];
  if (!name) return /^mcp__/.test(rule) ? `Connector tool ${rule.slice(5).replace(/__/, ' · ')}` : { exec: 'Every command', Bash: 'Every command', edit: 'Every file change', Edit: 'Every file change', read: 'Reading any file', Read: 'Reading any file' }[rule] ?? '';
  if (name === 'Exec' || /:\*$|[^*]\s\*$/.test(inside) && /^(Bash|PowerShell)$/.test(name)) return `Commands that start with “${inside.replace(/(:|\s)\*$/, '')}”${name === 'PowerShell' ? ' in PowerShell' : ''}`;
  return { Bash: `The command “${inside}”`, PowerShell: `The command “${inside}” in PowerShell`, Read: `Reading ${inside}`, Write: `Changing ${inside}`, Edit: `Changing ${inside}`, Fetch: `Opening ${inside.replace(/^domain:/, '')}`, WebFetch: `Opening ${inside.replace(/^domain:/, '')}` }[name] ?? '';
}

const EVENTS = { PreToolUse: 'Before a tool runs', PostToolUse: 'After a tool ran', UserPromptSubmit: 'When you send a message', Stop: 'When the agent finishes', SessionStart: 'When a session starts', SessionEnd: 'When a session ends', PermissionRequest: 'When it needs permission', PreCompact: 'Before the conversation is summarized', Notification: 'When it wants your attention', SubagentStop: 'When a subagent finishes', PostCompaction: 'After the conversation was summarized', SessionTitle: 'When a session gets its title' };
const FORM_EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SessionStart', 'SessionEnd'];

const pick = (label, pairs, value) => el('select', { ariaLabel: label }, ...pairs.map(([v, textContent]) => el('option', { value: v, textContent, selected: v === value })));
const field = (label, control, hint) => el('label', { className: 'form-row' }, el('span', { textContent: label }), control, ...(hint ? [el('small', { textContent: hint })] : []));

export async function rulesPage(kind, { agent, cwd, guard, reload }) {
  const { rules, hooks, files, errors } = await invoke('agent_rules', { agent: agent.id, cwd }), hook = kind === 'hooks', name = agent.name;
  const change = (run) => guard(async () => { try { await run(); } finally { await reload(); } });
  const drop = (label, run) => el('button', { type: 'button', className: 'tool-button', title: 'Remove', ariaLabel: `Remove ${label}`, onclick: run }, icon('close'));
  const row = (title, detail, where, action) => el('div', { className: 'item rule' }, el('div', {}, el('code', { textContent: title, title }), ...(detail ? [el('p', { textContent: detail })] : [])), el('small', { textContent: where }), action);
  const scopes = pick('Where', Object.entries(WHERE), 'user');

  const add = el('button', { className: 'primary', textContent: hook ? 'Add hook' : 'Add rule' });
  add.onclick = async () => {
    if (hook) {
      const when = pick('When', FORM_EVENTS.map((e) => [e, EVENTS[e]]), 'PostToolUse'), only = el('input', { ariaLabel: 'Only for tools', placeholder: agent === agents.devin ? 'edit|exec' : 'Edit|Write|Bash', spellcheck: false }), command = el('input', { ariaLabel: 'Command', required: true, placeholder: 'npm run lint', spellcheck: false }), tools = field('Only for tools', only, 'Leave empty for every tool.');
      when.onchange = () => { tools.hidden = !/ToolUse$/.test(when.value); };
      if (!await form('Add a hook', [el('p', { textContent: `${name} runs this command on your computer by itself, without asking, every time the moment you choose comes.` }), field('When', when), tools, field('Command', command, 'Details arrive as JSON on its input. Exit code 2 before a tool blocks that tool.'), field('Where', scopes)], 'Add')) return;
      return change(() => invoke('change_hook', { agent: agent.id, cwd, scope: scopes.value, event: when.value, matcher: tools.hidden ? '' : only.value.trim(), text: command.value.trim(), on: true }));
    }
    const what = pick('What', Object.entries(WHAT).map(([k, [label]]) => [k, label]), 'command'), value = el('input', { ariaLabel: 'Value', required: true, spellcheck: false, placeholder: WHAT.command[1] }), decision = pick('Decision', Object.entries(DECISION).map(([k, [label]]) => [k, label]), 'allow');
    what.onchange = () => { value.placeholder = WHAT[what.value][1]; };
    if (!await form('Add a rule', [field('What', what), field('Which', value), field('Decision', decision), field('Where', scopes)], 'Add')) return;
    // Mengizinkan hampir semuanya sebaiknya disengaja.
    const wide = decision.value === 'allow' && what.value === 'command' && /^(\*|cmd|powershell|pwsh|bash|sh|node|python3?|npx|sudo)?$/i.test(value.value.trim());
    if (wide && !await confirmAction('Allow this much?', `“${value.value.trim()}” can run any other program, so ${name} could do almost anything without asking.`, 'Allow anyway')) return;
    change(async () => { for (const rule of ruleFor(agent.id, what.value, value.value)) await invoke('change_rule', { agent: agent.id, cwd, scope: scopes.value, decision: decision.value, rule, on: true }); });
  };

  const lists = hook
    ? [...Map.groupBy(hooks, (h) => h.event)].flatMap(([event, list]) => [el('h3', { textContent: EVENTS[event] ?? event }), ...list.map((h) => row(h.text, [h.matcher && `Only for ${h.matcher}`, h.kind !== 'command' && h.kind].filter(Boolean).join(' · '), h.path ? h.path.split(/[\\/]/).slice(-2).join('/') : WHERE[h.scope],
      h.path ? el('button', { type: 'button', textContent: 'Show', title: h.path, onclick: () => guard(() => invoke('reveal', { path: h.path })) }) : drop(h.text, async () => { if (await confirmAction('Remove this hook?', h.text, 'Remove')) change(() => invoke('change_hook', { agent: agent.id, cwd, scope: h.scope, event: h.event, matcher: h.matcher, text: h.text, on: false })); })))])
    : Object.entries(DECISION).flatMap(([decision, [title, about]]) => { const list = rules.filter((r) => r.decision === decision); return [el('h3', { textContent: title }), el('p', { className: 'note', textContent: list.length ? about : `${about} Nothing here yet.` }), ...list.map((r) => row(r.rule, meaning(r.rule), WHERE[r.scope], drop(r.rule, async () => {
      if (decision === 'deny' && !await confirmAction('Remove this block?', `${name} will be able to do this again: ${meaning(r.rule) || r.rule}.`, 'Remove')) return;
      change(() => invoke('change_rule', { agent: agent.id, cwd, scope: r.scope, decision, rule: r.rule, on: false }));
    })))]; });
  return el('div', { className: 'page' }, el('div', { className: 'page-head' }, el('h2', { textContent: hook ? `Hooks for ${name}` : `Permissions for ${name}` }), add),
    el('p', { className: 'note', textContent: hook ? `Commands ${name} runs by itself at certain moments, such as formatting files after each change.` : `What ${name} may do without asking. Choices like “always allow” that you make in a conversation end up here too. Sessions that are already open may keep the old rules until you reopen them.` }),
    ...errors.map((text) => el('p', { className: 'note error', textContent: text })), ...(hook && !hooks.length ? [el('p', { textContent: 'No hooks yet.' })] : lists),
    el('p', { className: 'fine' }, 'Saved in: ', ...Object.entries(files).filter(([, f]) => f.exists).flatMap(([, f], i) => [...(i ? [', '] : []), el('button', { type: 'button', className: 'link', textContent: f.path.replaceAll('/', '\\'), onclick: () => guard(() => invoke('reveal', { path: f.path })) })])));
}
