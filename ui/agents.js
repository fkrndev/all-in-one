// Everything that differs between agents is here. Every session belongs to one agent, recognized by the prefix of its ID.
export const agents = {
  devin: {
    id: 'devin',
    name: 'Devin',
    // SWE-2.1 Max. The order matters: Devin puts effort back to Medium every time a model is set.
    defaults: [{ id: 'model', currentValue: 'swe-2-1-medium' }, { id: 'thought_level', currentValue: 'max' }],
    startMode: 'accept-edits',
    // Fills the main menu after the default model and the free models; the rest is under "More models".
    featured: [/^claude-opus-5-6/, /^claude-sonnet-5-6/, /^claude-fable-5-2/],
    paidBadge: 'Uses quota',
    instructions: 'AGENTS.md',
    // Fork, revert, side chat and Devin Cloud exist only in Devin.
    extras: true,
    // Claude accepts edited commands and continues by itself after background tasks; Devin does not.
    editsCommands: false,
    continuesAlone: false,
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    defaults: [{ id: 'model', currentValue: 'default' }],
    startMode: 'default',
    featured: [/^fable$/, /^sonnet$/, /^haiku$/],
    paidBadge: '',
    instructions: 'CLAUDE.md',
    extras: false,
    editsCommands: true,
    continuesAlone: true,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    // The CLI names its own usual model.
    defaults: [],
    startMode: 'default',
    featured: [/-astra$/, /-sol$/, /-luna$/],
    paidBadge: '',
    instructions: 'AGENTS.md',
    extras: false,
    editsCommands: false,
    continuesAlone: false,
  },
  muse: {
    id: 'muse',
    name: 'Muse',
    // muse.ai decides which model answers.
    defaults: [],
    startMode: 'default',
    featured: [/^muse$/],
    paidBadge: '',
    instructions: 'AGENTS.md',
    extras: false,
    editsCommands: false,
    continuesAlone: false,
    warning: 'Unofficial connection. It uses your muse.ai plan through muse-cli, which is not made by Meta. It can stop working at any time, and muse.ai could limit your account. What Muse reads in your project is sent to muse.ai.',
  },
};

/** All agents that ever worked on this session. */
export const agentsOf = (s) => (s.link ? Object.values(agents).filter((a) => s.link.parts[a.id]) : [agentOf(s)]);
export const otherThan = (agent) => (agent === agents.devin ? agents.claude : agents.devin);

/** An error because the quota ran out, not because of going too fast or another problem that can be tried again. */
export const outOfQuota = (text) => /quota[^.\n]*(exhausted|exceeded|used up|reached)|exhausted[^.\n]*quota|(session|weekly|usage|5-hour|opus|sonnet|subscription) limit|purchase on-demand usage/i.test(text);

export const agentOf = (s) => (s?.id?.startsWith('claude:') ? agents.claude : s?.id?.startsWith('codex:') ? agents.codex : s?.id?.startsWith('muse:') ? agents.muse : agents.devin);
