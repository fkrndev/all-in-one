// Questions from agents (ACP `elicitation/create`): from a schema to a card, and then to an answer.
import { el } from './render.js';

const option = (o) => (typeof o === 'object' ? { value: o.const, label: o.title ?? o.const, detail: o.description ?? '' } : { value: o, label: o, detail: '' });

/** Fields from the schema: { name, kind: 'choice' | 'text' | 'number' | 'boolean', multi, title, detail, options, required, ... }. */
export function fields(schema) {
  const required = new Set(schema?.required ?? []);
  return Object.entries(schema?.properties ?? {}).map(([name, p]) => {
    const base = { name, title: p.title ?? '', detail: p.description ?? '', required: required.has(name), initial: p.default, multi: p.type === 'array', options: [] };
    if (p.type === 'array') return { ...base, kind: 'choice', options: (p.items?.anyOf ?? p.items?.oneOf ?? p.items?.enum ?? []).map(option), min: p.minItems ?? 0, max: p.maxItems ?? Infinity };
    if (p.type === 'boolean') return { ...base, kind: 'boolean' };
    if (p.type === 'number' || p.type === 'integer') return { ...base, kind: 'number', whole: p.type === 'integer', min: p.minimum, max: p.maximum };
    const options = (p.oneOf ?? p.anyOf ?? p.enum ?? []).map(option);
    return options.length ? { ...base, kind: 'choice', options } : { ...base, kind: 'text' };
  });
}

/** The answer ready to send, or null while something required is missing or invalid. `values`: name → raw value. */
export function collect(list, values) {
  const content = {};
  for (const f of list) {
    const v = values.get(f.name);
    if (f.kind === 'choice' && f.multi) {
      const chosen = v ?? [];
      if (!chosen.length && !f.required) continue;
      if (chosen.length < Math.max(f.min, f.required ? 1 : 0) || chosen.length > f.max) return null;
      content[f.name] = chosen;
    } else if (f.kind === 'boolean') content[f.name] = Boolean(v);
    else if (v === undefined || v === '') { if (f.required) return null; } else if (f.kind === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n) || (f.whole && !Number.isInteger(n)) || n < (f.min ?? -Infinity) || n > (f.max ?? Infinity)) return null;
      content[f.name] = n;
    } else content[f.name] = v;
  }
  return content;
}

/** The answer in one line for the conversation. */
export function describeAnswer(list, content) {
  return list.filter((f) => f.name in content).map((f) => {
    const name = (v) => f.options.find((o) => o.value === v)?.label ?? (v === true ? 'Yes' : v === false ? 'No' : String(v));
    return [content[f.name]].flat().map(name).join(', ');
  }).filter(Boolean).join(' · ');
}

/** One page per question. The text for “Other” belongs to its question: `{ field, own }`. */
export function pages(list) {
  const own = new Map(list.filter((f) => f.name.endsWith('_other')).map((f) => [f.name.slice(0, -6), f]));
  return list.filter((f) => !(f.name.endsWith('_other') && list.some((x) => x.name === f.name.slice(0, -6)))).map((f) => ({ field: f, own: own.get(f.name) ?? null }));
}
const OTHER = '__other';

/** One question at a time: a click on an answer goes on to the next, and Back returns. */
export function questionCard({ message, schema, submit, skip }) {
  const list = fields(schema), steps = pages(list), values = new Map();
  let at = 0;
  const next = el('button', { type: 'submit', className: 'primary' }), back = el('button', { type: 'button', textContent: 'Back', onclick: () => go(at - 1) }), count = el('small', { className: 'count' });
  /** Whether this page may be left. */
  const done = ({ field, own }) => collect([field], values) !== null && !(own && [values.get(field.name) ?? []].flat().includes(OTHER) && !values.get(own.name));
  const check = () => { const last = at === steps.length - 1; next.textContent = last ? 'Submit' : 'Next'; next.disabled = last ? !steps.every(done) : Boolean(steps[at]) && !done(steps[at]); };
  const set = (f, v) => { values.set(f.name, v); check(); };
  for (const f of list) if (f.initial !== undefined) values.set(f.name, f.initial);
  function go(to) {
    at = Math.max(0, Math.min(steps.length - 1, to));
    nodes.forEach((n, i) => { n.hidden = i !== at; });
    back.hidden = at === 0;
    count.textContent = steps.length > 1 ? `${at + 1} of ${steps.length}` : '';
    check();
    if (card?.isConnected) (nodes[at].querySelector(':checked') ?? nodes[at].querySelector('input'))?.focus({ preventScroll: true });
  }

  const body = ({ field: f, own }) => {
    if (f.kind === 'boolean') { const c = el('input', { type: 'checkbox', checked: Boolean(f.initial) }); c.onchange = () => set(f, c.checked); return [el('label', { className: 'answer' }, c, el('span', { textContent: f.title || f.name }))]; }
    if (f.kind !== 'choice') { const c = el('input', { type: f.kind === 'number' ? 'number' : 'text', step: f.whole === false ? 'any' : '', value: f.initial ?? '', placeholder: f.required ? 'Your answer' : 'Optional', ariaLabel: f.title || f.name }); c.oninput = () => set(f, c.value.trim()); return [c]; }
    const words = own && el('input', { type: 'text', className: 'own', placeholder: 'Your own answer', ariaLabel: 'Your own answer', hidden: true });
    if (words) words.oninput = () => set(own, words.value.trim());
    return [...f.options.map((o) => {
      const now = () => [values.get(f.name) ?? []].flat();
      const c = el('input', { type: f.multi ? 'checkbox' : 'radio', name: f.name, checked: now().includes(o.value) });
      const other = words && o.value === OTHER, label = el('label', { className: 'answer' }, c, el('span', {}, el('b', { textContent: o.label }), ...(o.detail && !other ? [' ', el('small', { textContent: o.detail })] : [])));
      let pressed = false;
      label.onpointerdown = () => { pressed = true; };
      c.onchange = () => {
        set(f, f.multi ? (c.checked ? [...now(), o.value] : now().filter((x) => x !== o.value)) : o.value);
        if (words) { words.hidden = !now().includes(OTHER); if (other && c.checked) words.focus(); }
        // The arrow keys also change the choice, and must not leave the page.
        if (pressed && !f.multi && !other && at < steps.length - 1) { const from = at; setTimeout(() => { if (at === from) go(at + 1); }, 180); }
        pressed = false;
      };
      return label;
    }), ...(words ? [words] : [])];
  };
  const same = list.length === 1 && [list[0].title, list[0].detail].includes(message);
  const nodes = steps.map((step) => { const f = step.field; return el('fieldset', {}, ...(f.kind !== 'boolean' && (f.title || f.detail) ? [el('legend', { textContent: f.detail || f.title })] : []), ...body(step)); });
  const card = el('form', { className: 'ask question' }, ...(message && !same ? [el('small', { className: 'about', textContent: message })] : []), ...nodes,
    el('div', { className: 'buttons' }, count, el('span', { className: 'space' }), el('button', { type: 'button', className: 'quiet', textContent: 'Skip', title: 'Do not answer. You can also just type in the message box', onclick: skip }), back, next));
  card.onsubmit = (e) => { e.preventDefault(); if (at < steps.length - 1) { if (done(steps[at])) go(at + 1); return; } const content = steps.every(done) && collect(list, values); if (content) submit(content, describeAnswer(list, content)); };
  go(0);
  return card;
}
