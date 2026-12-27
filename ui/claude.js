// Pure functions: fit Claude's reports to the shapes the interface already uses.

/** `get_context_usage` as the context shape of the Usage page. */
export function contextOf(r) {
  return {
    modelLabel: r.model, totalTokens: r.totalTokens, maxTokens: r.maxTokens,
    sections: r.categories.filter((c) => c.kind === 'used' && c.tokens > 0).map((c) => ({ kind: c.name, tokens: c.tokens })),
  };
}

/** `get_usage` as one line of session usage. */
export function sessionOf(r) {
  const sum = (key) => Object.values(r.session?.model_usage ?? {}).reduce((a, m) => a + (m[key] ?? 0), 0);
  const uid = { input_tokens: sum('inputTokens') + sum('cacheCreationInputTokens'), cached_input_tokens: sum('cacheReadInputTokens'), output_tokens: sum('outputTokens') };
  return [{ tokenCostUsd: r.session?.total_cost_usd ?? 0, responseDimensions: Object.entries(uid).map(([name, value]) => ({ uid: name, kind: { type: 'cumulativeMetric', value } })) }];
}

const KINDS = { session: '5-hour limit', five_hour: '5-hour limit', weekly_all: 'Weekly limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly Opus limit', seven_day_sonnet: 'Weekly Sonnet limit' };

/** Plan limits from `get_usage`: { name, percent, resets }. Empty for an API key. */
export function limitsOf(r) {
  return (r.rate_limits?.limits ?? []).filter((x) => typeof x.percent === 'number').map((x) => ({
    kind: x.kind, name: KINDS[x.kind] ?? `${x.group === 'weekly' ? 'Weekly' : 'Usage'} limit${x.scope?.model?.display_name ? ` · ${x.scope.model.display_name}` : ''}`, percent: x.percent, resets: Date.parse(x.resets_at) || null }));
}

/** Codex's news about its limits, as `limitsOf` gives them. */
export function codexLimits(rate, before = []) {
  const now = [rate?.primary, rate?.secondary].filter((x) => typeof x?.usedPercent === 'number').map((x) => { const kind = x.windowDurationMins > 1440 ? 'weekly_all' : 'session'; return { kind, name: KINDS[kind], percent: Math.round(x.usedPercent), resets: x.resetsAt ? x.resetsAt * 1000 : null }; });
  return [...now, ...before.filter((x) => !now.some((y) => y.name === x.name))].sort((a, b) => a.name.localeCompare(b.name));
}

/** Updates from the news that comes with every answer. */
export function freshen(limits, info) {
  const now = Object.entries(info?.unifiedWindows ?? {}).filter(([, x]) => typeof x?.utilization === 'number').map(([kind, x]) => ({ kind, name: KINDS[kind] ?? kind, percent: Math.round(x.utilization * 100), resets: x.resetsAt ? x.resetsAt * 1000 : null }));
  return [...now, ...limits.filter((x) => !now.some((y) => y.name === x.name))].sort((a, b) => a.name.localeCompare(b.name));
}

/** Only the time when it is within a day, otherwise with the day. */
export function resetText(at, now = Date.now()) {
  if (!at) return '';
  const day = at - now > 20 * 3600_000 ? { weekday: 'short', day: 'numeric', month: 'short' } : {};
  return `resets ${new Date(at).toLocaleString('en-GB', { ...day, hour: '2-digit', minute: '2-digit' })}`;
}

const LIMITS = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet' };

/** A sentence for a usage limit that is reached, or null while there is some left. */
export function limitText(info, now = Date.now()) {
  if (info?.status !== 'rejected') return null;
  const name = LIMITS[info.rateLimitType] ?? 'usage', at = info.resetsAt ? new Date(info.resetsAt * 1000) : null;
  if (!at) return `Claude's ${name} limit is reached.`;
  const day = at.getTime() - now > 20 * 3600_000 ? { weekday: 'short', day: 'numeric', month: 'short' } : {};
  return `Claude's ${name} limit is reached. It resets ${at.toLocaleString('en-GB', { ...day, hour: '2-digit', minute: '2-digit' })}.`;
}

export const connectorsOf = (r) => r.mcpServers.map((c) => ({
  name: c.name, enabled: c.status !== 'disabled', status: c.status, off: [], known: c.tools ?? [],
  detail: c.description ?? c.config?.url ?? [c.config?.command, ...(c.config?.args ?? [])].filter(Boolean).join(' '),
}));

/** The account from `claude auth status`. */
export function accountOf(a) {
  // An API key is billed per use, so it must not look like a subscription.
  const key = a.loggedIn && a.authMethod !== 'claude.ai', plan = a.subscriptionType ?? '';
  return { signedIn: Boolean(a.loggedIn), key: Boolean(key), hasKey: Boolean(a.hasKey), email: a.email ?? '', name: !a.loggedIn ? 'Not signed in' : key ? 'API key' : a.email || 'Signed in', plan: key ? 'billed per use' : plan && plan[0].toUpperCase() + plan.slice(1) };
}
