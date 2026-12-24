// Tab "Side chat": pertanyaan sampingan yang memakai konteks percakapan tanpa masuk ke dalamnya.
import { el } from './render.js';
import { icon } from './icons.js';
import { agent } from './agents.js';

export function sideChat({ talk, view, send }) {
  const log = el('div', { className: 'side-log' }), field = el('textarea', { rows: 1, placeholder: 'Ask a side question', ariaLabel: 'Side question' });
  const form = el('form', { className: 'side-form' }, field, el('button', { type: 'submit', title: 'Ask', ariaLabel: 'Ask' }, icon('send')));
  const node = el('div', { className: 'side-chat' }, log, form);
  const hint = el('p', { className: 'note', textContent: `${agent.name} answers from this conversation without interrupting its work. Nothing here is added to the main chat.` });
  let current = null;

  const bottom = () => { log.scrollTop = log.scrollHeight; };
  function draw(s) {
    if (s === current && log.firstChild) return;
    current = s;
    log.replaceChildren(s?.side ? s.side.log : hint);
    bottom();
  }

  async function ask(s, text) {
    s.side ??= view(s.cwd);
    current = null;
    draw(s);
    const side = s.side;
    talk.user(side, { text });
    talk.begin(side);
    side.running = (side.running ?? 0) + 1;
    bottom();
    try { await send(s, text); } catch (error) { talk.note(side, String(error), 'error'); }
    if (!--side.running) talk.finish(side);
    bottom();
  }

  form.onsubmit = (e) => { e.preventDefault(); const text = field.value.trim(); if (!text || !current) return; field.value = ''; ask(current, text); };
  field.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  return { node, draw, ask, receive() { if (log.scrollHeight - log.scrollTop - log.clientHeight < 120) requestAnimationFrame(bottom); }, focus: () => field.focus() };
}
