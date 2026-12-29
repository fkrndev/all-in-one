// A WhatsApp call: the strip below the title bar with who it is, how it stands, and the buttons.
import { el } from './render.js';
import { icon } from './icons.js';

const two = (n) => String(n).padStart(2, '0');
export const lasting = (s) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${s >= 3600 ? two(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${two(Math.floor(s % 60))}`;
const STATES = { ringing: 'Voice call', calling: 'Calling…', reached: 'Ringing…', connecting: 'Connecting…' };

/** `bell.calls(name)` rings until `bell.calls(null)`. */
export function phoneLine({ node, devices, invoke, listen, guard, bell, face, volumes }) {
  // ---- How loud both sides are, also changed in the middle of a call ----

  const loud = { theirs: 100, mine: 100, ...volumes.get() }, apply = () => invoke('phone_volume', { theirs: loud.theirs, mine: loud.mine }).catch(() => {});
  const slide = (key, title, hint, min) => {
    const said = el('output', { textContent: `${loud[key]}%` }), i = el('input', { type: 'range', min, max: 300, step: 5, value: loud[key], ariaLabel: title });
    i.oninput = () => { loud[key] = Number(i.value); said.textContent = `${i.value}%`; apply(); };
    i.onchange = () => volumes.set(loud);
    i.ondblclick = () => { i.value = 100; i.oninput(); i.onchange(); };
    return el('label', {}, el('span', {}, title, said), i, el('small', { textContent: hint }));
  };
  const panel = el('div', { id: 'line-volume', role: 'group', ariaLabel: 'Volume of the call' }, slide('theirs', 'Their voice', 'Only for this call, not for other programs.', 0), slide('mine', 'Your voice', 'Quiet microphones are raised by themselves. Add more if they still hear you badly.', 20));
  panel.popover = 'auto';
  document.body.append(panel);
  function volume(e) { const r = e.currentTarget.getBoundingClientRect(); panel.togglePopover(); Object.assign(panel.style, { top: `${r.bottom + 8}px`, right: `${Math.max(8, innerWidth - r.right)}px` }); }
  apply();

  let call = { state: 'off' }, since = 0, timer = null, sound = {}, told = '', gone = null, level = null;
  const line = (what, more = {}) => invoke('whatsapp_line', { what, chat: null, on: null, ...more });
  const button = (text, shape, className, run, more = {}) => el('button', { type: 'button', className, title: text, ariaLabel: text, onclick: () => guard(run), ...more }, icon(shape), ...(more.word ? [el('span', { textContent: more.word })] : []));

  function draw() {
    const { state, name } = call;
    node.hidden = state === 'off' && !told;
    if (node.hidden) return node.replaceChildren();
    if (state === 'off') return node.replaceChildren(el('strong', { textContent: name }), el('span', { role: 'status', textContent: told }));
    const time = el('span', { className: 'line-time', role: 'status', textContent: state === 'on' ? lasting((Date.now() - since) / 1000) : `${call.video ? 'Video call' : STATES[state]}` });
    level = el('i', { className: 'line-level', ariaHidden: 'true' });
    const alone = state !== 'ringing' && sound.microphone === false, deaf = state !== 'ringing' && sound.speaker === false;
    node.replaceChildren(el('i', { className: `line-dot ${state}` }), face(call.chat, name), el('strong', { textContent: name }), time, ...(state === 'on' && !call.muted && !alone ? [level] : []),
      ...(alone ? [el('span', { className: 'line-note', role: 'status', textContent: 'No microphone. Call stays connected. Reconnect or choose another input.' })] : []),
      ...(deaf ? [el('span', { className: 'line-note', role: 'status', textContent: 'Output unavailable. Reconnect or choose another speaker.' })] : []),
      ...(sound.theirs && state === 'on' ? [el('span', { className: 'line-quiet', textContent: 'Their microphone is off' })] : []), ...(state === 'ringing' && call.video ? [el('span', { className: 'line-quiet', textContent: 'Answered here with sound only' })] : []), el('span', { className: 'space' }),
      Object.assign(button('Volume of both voices', 'sound', 'line-devices', () => {}), { onclick: volume, ariaHasPopup: 'dialog' }),
      button('WhatsApp audio devices', 'headset', 'line-devices', devices.call, { ariaHasPopup: 'dialog' }),
      ...(state === 'ringing' ? [button('Decline', 'call', 'line-end', () => line('hang_up'), { word: 'Decline' }), button('Answer', 'call', 'line-answer', () => line('answer'), { word: 'Answer' })]
        : [button(call.muted ? 'Turn your microphone on' : 'Mute your microphone', call.muted ? 'mute' : 'mic', 'line-mute', () => line('mute', { on: !call.muted }), { ariaPressed: String(call.muted) }), button('Hang up', 'call', 'line-end', () => line('hang_up'), { word: 'Hang up' })]));
  }
  function hear(n) {
    const before = call.state;
    call = n;
    if (n.state !== 'off' && before === 'off') { sound = {}; told = ''; clearTimeout(gone); }
    if (n.state === 'on' && before !== 'on') since = Date.now();
    clearInterval(timer);
    if (n.state === 'on') timer = setInterval(() => { const t = node.querySelector('.line-time'); if (t) t.textContent = lasting((Date.now() - since) / 1000); }, 1000);
    bell.calls(n.state === 'ringing' ? n.name : null);
    if (n.state === 'off' && panel.matches(':popover-open')) panel.hidePopover();
    if (n.state === 'off') {
      told = [n.note, before === 'on' ? lasting((Date.now() - since) / 1000) : ''].filter(Boolean).join(' · ');
      clearTimeout(gone);
      gone = setTimeout(() => { told = ''; draw(); }, 6000);
    }
    draw();
  }
  listen('whatsapp', ({ payload: n }) => {
    if (n.news === 'line') return hear(n);
    if (n.news === 'line-heard' && 'muted' in n) { sound.theirs = n.muted; draw(); }
    if (n.news !== 'line-sound') return;
    if ('level' in n) { level?.style.setProperty('--level', `${Math.min(100, Math.round(n.level * 420))}%`); return; }
    Object.assign(sound, n);
    draw();
  });
  return { call: (chat) => line('call', { chat }), busy: () => call.state !== 'off' };
}
