// Fungsi murni: menyesuaikan laporan Claude dengan bentuk yang sudah dipakai tampilan.

/** `get_context_usage` menjadi bentuk konteks halaman Usage. */
export function contextOf(r) {
  return {
    modelLabel: r.model, totalTokens: r.totalTokens, maxTokens: r.maxTokens,
    sections: r.categories.filter((c) => c.kind === 'used' && c.tokens > 0).map((c) => ({ kind: c.name, tokens: c.tokens })),
  };
}

/** `get_usage` menjadi satu baris pemakaian sesi. */
export function sessionOf(r) {
  const sum = (key) => Object.values(r.session?.model_usage ?? {}).reduce((a, m) => a + (m[key] ?? 0), 0);
  const uid = { input_tokens: sum('inputTokens') + sum('cacheCreationInputTokens'), cached_input_tokens: sum('cacheReadInputTokens'), output_tokens: sum('outputTokens') };
  return [{ tokenCostUsd: r.session?.total_cost_usd ?? 0, responseDimensions: Object.entries(uid).map(([name, value]) => ({ uid: name, kind: { type: 'cumulativeMetric', value } })) }];
}

const LIMITS = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet' };

/** Kalimat untuk batas pemakaian yang sudah habis, atau null kalau masih ada. */
export function limitText(info, now = Date.now()) {
  if (info?.status !== 'rejected') return null;
  const name = LIMITS[info.rateLimitType] ?? 'usage', at = info.resetsAt ? new Date(info.resetsAt * 1000) : null;
  if (!at) return `Claude's ${name} limit is reached.`;
  const day = at.getTime() - now > 20 * 3600_000 ? { weekday: 'short', day: 'numeric', month: 'short' } : {};
  return `Claude's ${name} limit is reached. It resets ${at.toLocaleString('en-GB', { ...day, hour: '2-digit', minute: '2-digit' })}.`;
}

export const connectorsOf = (r) => r.mcpServers.map((c) => ({
  name: c.name, enabled: c.status !== 'disabled', status: c.status, off: [], known: c.tools ?? [],
  detail: c.config?.url ?? [c.config?.command, ...(c.config?.args ?? [])].filter(Boolean).join(' '),
}));

/** Akun dari `claude auth status`. */
export function accountOf(a) {
  // Kunci API ditagih per pemakaian, jadi tidak boleh terlihat seperti langganan.
  const key = a.loggedIn && a.authMethod !== 'claude.ai', plan = a.subscriptionType ?? '';
  return { signedIn: Boolean(a.loggedIn), key: Boolean(key), hasKey: Boolean(a.hasKey), email: a.email ?? '', name: !a.loggedIn ? 'Not signed in' : key ? 'API key' : a.email || 'Signed in', plan: key ? 'billed per use' : plan && plan[0].toUpperCase() + plan.slice(1) };
}
