// One message for several models: each works on it in its own copy of the project.
import { el } from './render.js';
import { dialog } from './ui.js';

const MOST = 4;

/** The models that can be picked, per agent: those each one offered the last time it was used. */
export function offered(agents, offers, free = () => false) {
  return Object.values(agents).map((agent) => ({ agent, models: (offers[agent.id]?.model ?? []).map(([value, name]) => ({ value, name, free: free(agent, value) })) })).filter((x) => x.models.length);
}
/** Files named in the message are those of the copy, not of the project it was made from. */
export function moved(blocks, from, to) {
  const place = (path) => encodeURI(path.replaceAll('\\', '/')).replaceAll('#', '%23'), old = place(from).toLowerCase();
  return blocks.map((b) => { const at = b.type === 'resource_link' ? b.uri.toLowerCase().indexOf(`${old}/`) : -1; return at < 0 ? b : { ...b, uri: b.uri.slice(0, at) + place(to) + b.uri.slice(at + old.length) }; });
}

/** Asks which models get the message. Null when the user changed their mind, otherwise `[{ agent, value, name }]`. */
export const pick = (groups, text) => dialog((form, done) => {
  const chosen = new Map(), send = el('button', { type: 'submit', className: 'primary' }), field = el('input', { type: 'search', placeholder: 'Search models', ariaLabel: 'Search models' });
  const boxes = groups.flatMap(({ agent, models }) => models.map((m) => {
    const box = el('input', { type: 'checkbox' }), row = el('label', { className: 'compare-model' }, box, el('span', { textContent: m.name }), ...(m.free ? [el('small', { className: 'free', textContent: 'Free' })] : []));
    box.onchange = () => { if (box.checked) chosen.set(box, { agent, ...m }); else chosen.delete(box); draw(); };
    return { box, row, agent, words: `${agent.name} ${m.name}`.toLowerCase() };
  }));
  function draw() {
    send.textContent = chosen.size > 1 ? `Send to ${chosen.size} models` : 'Choose at least two';
    send.disabled = chosen.size < 2;
    for (const { box } of boxes) box.disabled = !box.checked && chosen.size >= MOST;
  }
  field.oninput = () => { for (const b of boxes) b.row.hidden = !b.words.includes(field.value.trim().toLowerCase()); };
  form.onsubmit = (e) => { e.preventDefault(); done([...chosen.values()]); };
  form.append(el('strong', { textContent: 'Send to several models' }),
    el('p', { textContent: `Up to ${MOST} models work on “${text.replace(/\s+/g, ' ').slice(0, 80)}” at the same time, each in its own copy of the project on a new branch. Each one uses quota. Changes you have not committed are not in the copies.` }),
    ...(boxes.length > 10 ? [field] : []),
    el('div', { className: 'compare-list' }, ...groups.flatMap(({ agent }) => [el('small', { textContent: agent.name }), ...boxes.filter((b) => b.agent === agent).map((b) => b.row)])),
    el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(null) }), send));
  draw();
});
