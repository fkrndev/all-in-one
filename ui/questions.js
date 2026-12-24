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

export function questionCard({ message, schema, submit, skip }) {
  const list = fields(schema), values = new Map(), send = el('button', { type: 'submit', className: 'primary', textContent: 'Submit' });
  const check = () => { send.disabled = !collect(list, values); };
  const set = (f, v) => { values.set(f.name, v); check(); };
  for (const f of list) if (f.initial !== undefined) values.set(f.name, f.initial);

  const body = (f) => {
    if (f.kind === 'boolean') { const c = el('input', { type: 'checkbox', checked: Boolean(f.initial) }); c.onchange = () => set(f, c.checked); return [el('label', { className: 'answer' }, c, el('span', { textContent: f.title || f.name }))]; }
    if (f.kind !== 'choice') { const c = el('input', { type: f.kind === 'number' ? 'number' : 'text', step: f.whole === false ? 'any' : '', value: f.initial ?? '', placeholder: f.required ? 'Your answer' : 'Optional', ariaLabel: f.title || f.name }); c.oninput = () => set(f, c.value.trim()); return [c]; }
    return f.options.map((o) => {
      const now = () => [values.get(f.name) ?? []].flat();
      const c = el('input', { type: f.multi ? 'checkbox' : 'radio', name: f.name, checked: now().includes(o.value) });
      c.onchange = () => set(f, f.multi ? (c.checked ? [...now(), o.value] : now().filter((x) => x !== o.value)) : o.value);
      return el('label', { className: 'answer' }, c, el('span', {}, el('b', { textContent: o.label }), ...(o.detail ? [el('small', { textContent: o.detail })] : [])));
    });
  };
  const same = list.length === 1 && [list[0].title, list[0].detail].includes(message);
  const card = el('form', { className: 'ask question' }, ...(message && !same ? [el('strong', { textContent: message })] : []), ...list.map((f) => el('fieldset', {},
    ...(f.kind !== 'boolean' && (f.title || f.detail) ? [el('legend', {}, ...(f.title && f.detail ? [el('small', { textContent: f.title }), f.detail] : [f.title || f.detail]))] : []), ...body(f))),
  el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Skip', title: 'Do not answer; tell the agent in chat instead', onclick: skip }), send));
  card.onsubmit = (e) => { e.preventDefault(); const content = collect(list, values); if (content) submit(content, describeAnswer(list, content)); };
  check();
  return card;
}
