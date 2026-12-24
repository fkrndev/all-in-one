// Tab "Usage": pemakaian konteks dan token sesi ini, dari perintah Devin yang tidak memakai model.
import { el, markdown } from './render.js';

const NAMES = { systemPrompt: 'System prompt', tools: 'Tools', messages: 'Messages', files: 'Files', rules: 'Rules', skills: 'Skills' };
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** Perintah atau jawaban laporan pemakaian di riwayat sesi. */
export function isReport(u) {
  const text = u.content?.text ?? '';
  if (u.sessionUpdate === 'user_message_chunk') return text === '/context' || text === '/session-stats';
  return Boolean(u._meta?.['cognition.ai/contextUsage'] ?? u._meta?.['cognition.ai/sessionStats']) || text.startsWith('**Context Usage');
}

/** Jumlah token dan biaya semua giliran. */
export function totals(requests) {
  const sum = { turns: requests.length, input: 0, cached: 0, output: 0, cost: 0 };
  const NAME = { input_tokens: 'input', cached_input_tokens: 'cached', output_tokens: 'output' };
  for (const r of requests) {
    sum.cost += r.tokenCostUsd ?? 0;
    for (const d of r.responseDimensions ?? []) if (NAME[d.uid]) sum[NAME[d.uid]] += d.kind?.value ?? 0;
  }
  return sum;
}

export function usageView({ ask, plan }) {
  const node = el('div', { className: 'usage-view' });
  let turn = 0;

  function context(c) {
    const share = (n) => `${((n / c.maxTokens) * 100).toFixed(1)}%`;
    const bar = el('div', { className: 'context-bar' }, ...c.sections.map((x, i) => { const part = el('i', { title: `${NAMES[x.kind] ?? x.kind}: ${short(x.tokens)}` }); part.style.width = share(x.tokens); part.dataset.tone = i % 4; return part; }));
    return [el('h2', { textContent: 'Context' }), el('p', { textContent: `${c.modelLabel} · ${short(c.totalTokens)} of ${short(c.maxTokens)} tokens (${share(c.totalTokens)})` }), bar,
      ...c.sections.map((x, i) => { const dot = el('i', { className: 'tone' }); dot.dataset.tone = i % 4; return el('div', { className: 'usage-row' }, dot, el('span', { textContent: NAMES[x.kind] ?? x.kind }), el('small', { textContent: `${short(x.tokens)} · ${share(x.tokens)}` })); })];
  }

  let running = null;
  /** Permintaan yang datang selagi yang lama berjalan memakai hasil yang sama. */
  function refresh(s) {
    if (running?.s !== s) running = { s, done: load(s).finally(() => { if (running?.s === s) running = null; }) };
    return running.done;
  }

  function session(requests) {
    const t = totals(requests), row = (name, value) => el('div', { className: 'usage-row' }, el('span', { textContent: name }), el('small', { textContent: value }));
    return [row('Turns', String(t.turns)), row('Input tokens', short(t.input)), row('Cached input tokens', short(t.cached)), row('Output tokens', short(t.output)), row('Cost', t.cost ? `$${t.cost.toFixed(t.cost < 0.1 ? 4 : 2)}` : 'Free')];
  }

  /** Sisa kuota paket, di atas pemakaian sesi. */
  function quota(s) {
    const { limits, link } = plan(s);
    return [el('h2', { textContent: 'Plan' }), ...limits.flatMap((x) => {
      const bar = el('div', { className: `quota ${x.percent >= 90 ? 'full' : x.percent >= 75 ? 'high' : ''}` }, el('i'));
      bar.firstChild.style.width = `${Math.min(100, x.percent)}%`;
      return [el('div', { className: 'usage-row' }, el('span', { textContent: x.name }), el('small', { textContent: `${x.percent}% used · ${x.reset}` })), bar];
    }), ...(link ? [el('p', {}, `${link.text} `, el('a', { href: link.url, textContent: link.label }))] : [])];
  }

  async function load(s) {
    const mine = ++turn;
    if (!s) return;
    if (s.busy || !s.ready) { if (!node.firstChild) node.replaceChildren(el('p', { className: 'note', textContent: 'Usage is available when the agent is not working.' })); return; }
    try {
      const used = await ask(s, '/context'), stats = await ask(s, '/session-stats');
      const top = quota(s);
      if (mine !== turn) return;
      const c = used.meta['cognition.ai/contextUsage'], requests = stats.meta['cognition.ai/sessionStats']?.requests;
      node.replaceChildren(...top, ...(c ? context(c) : [el('p', { className: 'note', textContent: used.text })]), el('h2', { textContent: 'This session' }), ...(requests?.length ? session(requests) : [el('div', { className: 'agent' }, ...markdown(stats.text))]));
    } catch (error) { if (mine === turn) node.replaceChildren(el('p', { className: 'note error', textContent: String(error) })); }
  }
  return { node, refresh };
}
