// The "Side chat" tab: side questions that use the conversation's context without entering it.
import { el } from './render.js';
import { icon } from './icons.js';
import { agentOf } from './agents.js';

export const RECAP = 'Recap this session in a few short bullets: what the goal is, what is done, what is still open, and anything I need to decide.';

export function sideChat({ talk, view, send }) {
  const log = el('div', { className: 'side-log' }), field = el('textarea', { rows: 1, placeholder: 'Ask a side question', ariaLabel: 'Side question' });
  const form = el('form', { className: 'side-form' }, field, el('button', { type: 'submit', title: 'Ask', ariaLabel: 'Ask' }, icon('send')));
  const node = el('div', { className: 'side-chat' }, log, form);
  const hint = (s) => el('div', { className: 'note' }, el('p', { textContent: `${agentOf(s).name} answers from this conversation without interrupting its work. Nothing here is added to the main chat.` }), ...(s && !s.empty ? [el('button', { type: 'button', textContent: 'Recap this session', onclick: () => ask(s, RECAP, 'Recap this session') })] : []));
  let current = null, fresh = null;

  const bottom = () => { log.scrollTop = log.scrollHeight; };
  function draw(s) {
    if (s === current && log.firstChild && s?.empty === fresh) return;
    fresh = s?.empty;
    current = s;
    log.replaceChildren(s?.side ? s.side.log : hint(s));
    bottom();
  }

  /** `shown`: what appears as the question, when that differs from what is sent. */
  async function ask(s, text, shown = text) {
    s.side ??= view(s.cwd);
    current = null;
    draw(s);
    const side = s.side;
    talk.user(side, { text: shown });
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
