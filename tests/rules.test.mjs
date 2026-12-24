import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= {};
const { meaning, ruleFor } = await import('../ui/rules.js');

test('rules are written in each agent’s own language', () => {
  assert.deepEqual(ruleFor('devin', 'command', ' npm run '), ['Exec(npm run)']);
  assert.deepEqual(ruleFor('claude', 'command', 'git'), ['Bash(git:*)', 'PowerShell(git:*)']);
  assert.deepEqual([ruleFor('devin', 'edit', '.env*'), ruleFor('claude', 'edit', '.env*')], [['Write(.env*)'], ['Edit(.env*)']]);
  assert.deepEqual([ruleFor('devin', 'site', 'https://a.com/x'), ruleFor('claude', 'site', 'a.com')], [['Fetch(domain:a.com)'], ['WebFetch(domain:a.com)']]);
});

test('rules are explained in plain words', () => {
  for (const [rule, text] of [['Exec(npm run)', 'Commands that start with “npm run”'], ['Bash(git:*)', 'Commands that start with “git”'], ['Bash(npm test)', 'The command “npm test”'], ['PowerShell(git *)', 'Commands that start with “git” in PowerShell'], ['Edit(src/**)', 'Changing src/**'], ['WebFetch(domain:a.com)', 'Opening a.com'], ['mcp__github__list', 'Connector tool github · list'], ['aneh', '']]) assert.equal(meaning(rule), text, rule);
});
