// The usage report: tokens per day, agent and model of the last 30 days, for all agents together.
import { el } from './render.js';
import { signs } from './logos.js';
import { amount, chart, chartOf } from './chart.js';

const DAY = 86_400_000;
/** Dollars per million tokens for input, cached input, input written to the cache, and output. Only where the public price is known. */
const PRICES = [
  [/^claude-(?:fable|mythos)-5-2/, [8, 0.2, 10, 40]], [/^claude-(?:fable|mythos)-5/, [10, 1, 12.5, 50]], [/^claude-opus-5-[56]/, [4, 0.2, 5, 20]], [/^claude-opus-(?:5|4-[678])/, [5, 0.5, 6.25, 25]],
  [/^claude-sonnet-5-[56]/, [2, 0.1, 2.5, 10]], [/^claude-sonnet-5/, [2, 0.2, 2.5, 10]], [/^claude-sonnet-4-6/, [3, 0.3, 3.75, 15]], [/^claude-haiku-5-5/, [0.1, 0.01, 0.125, 0.5]], [/^claude-haiku-4-5/, [1, 0.1, 1.25, 5]],
];
/** What these tokens would cost through the API, or null when the price is not known. */
export function cost(agent, model, tokens) {
  const price = agent === 'claude' && PRICES.find(([name]) => name.test(model))?.[1];
  return price ? tokens.reduce((sum, n, i) => sum + (n * price[i]) / 1e6, 0) : null;
}
const whole = (tokens) => tokens.reduce((a, b) => a + b, 0);

/** The rows of `spending` for the last `count` days: per day and agent, and per model, the largest first. */
export function summary({ today, days }, count, agents, what = whole) {
  const first = today - count + 1, used = days.filter((x) => x.day >= first), models = new Map();
  for (const x of used) {
    const key = `${x.agent}|${x.model}`, m = models.get(key) ?? { agent: x.agent, model: x.model, tokens: [0, 0, 0, 0], answers: 0 };
    m.tokens = m.tokens.map((n, i) => n + x.tokens[i]);
    m.answers += x.answers;
    models.set(key, m);
  }
  const list = [...models.values()].map((m) => ({ ...m, cost: cost(m.agent, m.model, m.tokens) })).sort((a, b) => whole(b.tokens) - whole(a.tokens));
  return {
    labels: Array.from({ length: count }, (_, i) => new Date((first + i) * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })),
    // Every agent keeps its place, and with it its color, also when it was not used.
    series: agents.map((agent) => ({ name: agent.name, values: Array.from({ length: count }, (_, i) => used.filter((x) => x.agent === agent.id && x.day === first + i).reduce((sum, x) => sum + what(x.tokens), 0)) })),
    models: list,
    today: used.filter((x) => x.day === today).reduce((sum, x) => sum + whole(x.tokens), 0),
    total: list.reduce((sum, m) => sum + whole(m.tokens), 0), answers: list.reduce((sum, m) => sum + m.answers, 0),
    cost: list.reduce((sum, m) => sum + (m.cost ?? 0), 0),
  };
}

export function spendingPage({ invoke, agents, limits }) {
  const node = el('div', { className: 'page spending' });
  let data = null, count = 30, what = 'all', failed = null, reading = false;
  const choice = (label, options, now, pick) => el('div', { className: 'segments', role: 'group', ariaLabel: label }, ...options.map(([value, text]) => el('button', { type: 'button', textContent: text, ariaPressed: String(value === now()), onclick: () => { pick(value); draw(); } })));
  const tile = (label, value, note = '') => el('div', { className: 'stat' }, el('small', { textContent: label }), el('strong', { textContent: value }), el('small', { textContent: note }));
  const cell = (n) => el('td', { textContent: n ? amount(n) : '–', title: n ? n.toLocaleString('en-US') : '' });

  function draw() {
    const head = [el('h2', { textContent: 'Usage' }), el('p', { className: 'note', textContent: 'Tokens of all agents on this computer, also from outside this app. Counted from the histories the agents keep themselves; nothing is sent anywhere.' })];
    if (failed) return node.replaceChildren(...head, el('p', { className: 'note error', textContent: failed }));
    if (!data) return node.replaceChildren(...head, el('p', { className: 'note', textContent: 'Reading…' }));
    const sum = summary(data, count, agents, what === 'all' ? whole : (tokens) => tokens[3]);
    node.replaceChildren(...head,
      el('div', { className: 'spending-bar' }, choice('Period', [[7, '7 days'], [30, '30 days']], () => count, (v) => { count = v; }), choice('What is counted', [['all', 'All tokens'], ['output', 'Only output']], () => what, (v) => { what = v; }), el('small', { role: 'status', textContent: data.whole ? '' : 'Still reading older history…' })),
      el('div', { className: 'stats' }, tile('Today', amount(sum.today), 'tokens'), tile(`Last ${count} days`, amount(sum.total), `tokens · ${sum.answers.toLocaleString('en-US')} answers`), ...(sum.cost ? [tile('Claude at API prices', `about $${sum.cost < 100 ? sum.cost.toFixed(2) : Math.round(sum.cost).toLocaleString('en-US')}`, 'not your bill when you have a subscription')] : [])),
      ...(sum.answers ? [...(sum.total ? [chart(chartOf({ kind: 'column', title: what === 'all' ? 'Tokens per day' : 'Output tokens per day', stacked: true, labels: sum.labels, series: sum.series }))] : []),
        el('h3', { textContent: 'By model' }), el('div', { className: 'chart-table tall' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Model', 'Answers', 'Input', 'From cache', 'To cache', 'Output', 'API price'].map((x) => el('th', { textContent: x })))),
          el('tbody', {}, ...sum.models.map((m) => el('tr', {}, el('th', {}, signs([agents.find((a) => a.id === m.agent)]), ` ${m.model}`), cell(m.answers), ...m.tokens.map(cell), el('td', { textContent: m.cost === null ? '–' : `$${m.cost.toFixed(2)}` })))))),
        ...(sum.models.some((m) => m.agent === 'muse') ? [el('p', { className: 'note', textContent: 'muse.ai does not say how many tokens Muse uses or how much of your plan is left, so only its answers in this app are counted.' })] : [])]
        : data.whole ? [el('p', { className: 'note', textContent: 'No agent was used in this period.' })] : []),
      ...limits().flatMap(({ name, list }) => [el('h3', { textContent: `Limits of ${name}` }), ...list.map((x) => { const bar = el('div', { className: `quota ${x.percent >= 90 ? 'full' : x.percent >= 75 ? 'high' : ''}` }, el('i')); bar.firstChild.style.width = `${Math.min(100, x.percent)}%`; return el('div', {}, el('div', { className: 'usage-row' }, el('span', { textContent: x.name }), el('small', { textContent: `${x.percent}% used${x.reset ? ` · ${x.reset}` : ''}` })), bar); })]));
  }
  /** Large histories are read in stretches, as long as the page is open. */
  async function read() {
    if (reading) return;
    reading = true;
    try {
      do { data = await invoke('spending', { zone: -new Date().getTimezoneOffset() }); failed = null; draw(); } while (!data.whole && node.isConnected);
    } catch (e) { failed = String(e); draw(); } finally { reading = false; }
  }
  return { open() { draw(); setTimeout(read); return node; } };
}
