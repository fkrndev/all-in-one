// A second session next to the main one: its own conversation, permissions and message box. Other choices are in the main one.
import { el } from './render.js';
import { showQueue } from './queue.js';
import { icon } from './icons.js';
import { signs } from './logos.js';
import { agentOf } from './agents.js';

export function split({ node, send, stop, swap, close, queueRows }) {
  const scroll = el('div', { className: 'beside-scroll' }), title = el('strong'), who = el('span');
  const field = el('textarea', { rows: 1, ariaLabel: 'Message to the session on the right' }), go = el('button', { type: 'submit', className: 'beside-send' });
  const form = el('form', { className: 'side-form' }, field, go), waiting = el('div', { className: 'queue', hidden: true });
  const act = (name, label, run) => el('button', { type: 'button', className: 'tool-button', title: label, ariaLabel: label, onclick: run }, icon(name));
  node.append(el('div', { className: 'beside-bar' }, title, who, el('span', { className: 'space' }), act('swap', 'Swap the two sessions', swap), act('close', 'Close side by side', close)), scroll, waiting, form);
  let session = null, shown = '';

  const grow = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 200)}px`; };
  const stops = () => Boolean(session?.busy) && !field.value.trim();
  function draw() {
    if (!session) return;
    const agent = agentOf(session), key = [session.title, agent.id, stops(), session.ready, Boolean(field.value.trim()), session.busy, ...session.queue.map((m) => m.text)].join('|');
    if (key === shown) return;
    shown = key;
    title.textContent = title.title = session.title || 'New session';
    who.replaceChildren(signs([agent]));
    field.placeholder = session.busy ? 'Ctrl+Enter to queue' : `Message ${agent.name}`;
    waiting.hidden = !session.queue.length;
    showQueue(waiting, queueRows(session));
    go.title = go.ariaLabel = stops() ? 'Stop (Esc)' : 'Send (Enter)';
    go.disabled = !stops() && !field.value.trim();
    go.replaceChildren(stops() ? el('i') : icon('send'));
  }
  function show(s) {
    node.hidden = !s;
    if (s !== session) { field.value = ''; grow(); }
    session = s;
    shown = '';
    scroll.replaceChildren(...(s ? [s.log] : []));
    scroll.scrollTop = scroll.scrollHeight;
    draw();
  }

  field.oninput = () => { grow(); draw(); };
  form.onsubmit = (e) => { e.preventDefault(); if (stops()) stop(session); else submit(false); };
  function submit(queue) {
    const text = field.value.trim();
    if (!text) return;
    field.value = '';
    grow();
    send(session, text, queue);
    draw();
  }
  node.onkeydown = (e) => {
    if (e.key === 'Escape' && session?.busy) { e.stopPropagation(); stop(session); }
    if (e.target === field && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (e.ctrlKey) submit(true); else if (field.value.trim()) submit(false); }
  };
  return { scroll, show, draw, focus: () => field.focus() };
}
