// Semua yang berbeda antar-agent ada di sini. Setiap sesi milik satu agent, dikenali dari awalan ID-nya.
export const agents = {
  devin: {
    id: 'devin',
    name: 'Devin',
    // SWE-2.1 Max. Urutannya penting: Devin mengembalikan effort ke Medium setiap kali model dipasang.
    defaults: [{ id: 'model', currentValue: 'swe-2-1-medium' }, { id: 'thought_level', currentValue: 'max' }],
    startMode: 'accept-edits',
    // Mengisi menu utama setelah model bawaan dan model gratis; sisanya ada di "More models".
    featured: [/^claude-opus-5-6/, /^claude-sonnet-5-6/, /^claude-fable-5-2/],
    paidBadge: 'Uses quota',
    instructions: 'AGENTS.md',
    // Fork, revert, obrolan samping, dan Devin Cloud hanya ada di Devin.
    extras: true,
    // Claude menerima perintah yang diubah dan melanjutkan sendiri setelah tugas latar; Devin tidak.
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
};

/** Semua agent yang pernah mengerjakan sesi ini. */
export const agentsOf = (s) => (s.link ? Object.values(agents).filter((a) => s.link.parts[a.id]) : [agentOf(s)]);
export const otherThan = (agent) => (agent === agents.devin ? agents.claude : agents.devin);

/** Galat karena kuota habis, bukan karena terlalu cepat atau masalah lain yang bisa dicoba lagi. */
export const outOfQuota = (text) => /quota[^.\n]*(exhausted|exceeded|used up|reached)|exhausted[^.\n]*quota|(session|weekly|usage|5-hour|opus|sonnet|subscription) limit|purchase on-demand usage/i.test(text);

export const agentOf = (s) => (s?.id?.startsWith('claude:') ? agents.claude : agents.devin);
