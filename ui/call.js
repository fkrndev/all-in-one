// The "Call transcript" tab: writes down what is said in a call, with the user and the others apart.
import { el } from './render.js';
import { icon } from './icons.js';
import { clipboard, confirmAction } from './ui.js';

const { invoke, Channel } = window.__TAURI__?.core ?? {};
const NAMES = { me: 'You', others: 'Others' };
const PROBLEMS = {
  start: 'It could not start. Check that Google Chrome opens normally, then try again.',
  'old-chrome': 'This needs a newer Google Chrome. Update it, then try again.',
  network: 'It needs the internet, and Google could not be reached.',
  'language-not-supported': 'Google does not support this language. Choose another one in Settings.',
};
const two = (n) => String(n).padStart(2, '0'), clock = (at) => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** Consecutive sentences of the same speaker are joined, unless the pause is long. */
export function join(lines, { who, text, at }, gap = 20_000) {
  const last = lines.at(-1);
  if (last?.who === who && at - last.until < gap && last.text.length < 600) { last.text += ` ${text}`; last.until = at; } else lines.push({ who, text, at, until: at });
  return lines;
}
export function transcript(lines, started) {
  const d = new Date(started);
  return `# Call on ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} at ${clock(started)}\n\nWritten by speech recognition, so names and details can be wrong. "You" is the user of this computer, "Others" is everyone else on the call.\n\n${lines.map((x) => `**${NAMES[x.who]}** (${clock(x.at)}): ${x.text}`).join('\n\n')}\n`;
}

export function callView({ language, languageName, guard, attach, reveal, changed }) {
  const log = el('div', { className: 'call-log' }), bar = el('div', { className: 'call-bar' }), node = el('div', { className: 'call' }, bar, log), live = { me: null, others: null };
  let state = 'off', lines = [], started = 0, name = '', path = null, warning = '', saving = null;

  const button = (text, run, className = '') => el('button', { type: 'button', textContent: text, className, onclick: run });
  function drawBar() {
    const running = state !== 'off';
    bar.replaceChildren(el('i', { className: state }), el('strong', { textContent: { off: lines.length ? 'Finished' : 'Not listening', starting: 'Starting…', on: 'Listening to the call', stopping: 'Finishing…' }[state] }), el('small', { textContent: languageName() }), el('span', { className: 'space' }),
      ...(running ? [button('Stop', stop, 'danger-fill')] : [button(lines.length ? 'New transcript' : 'Start', start, 'primary')]));
    changed();
  }
  const row = (x) => el('div', { className: `said ${x.who}` }, el('small', { textContent: `${NAMES[x.who]} · ${clock(x.at)}` }), el('p', { textContent: x.text }));
  function draw() {
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.replaceChildren(...(warning ? [el('p', { className: 'note', textContent: warning })] : []),
      ...(lines.length || state !== 'off' ? [] : [el('p', { className: 'note', textContent: 'Writes down what is said in Google Meet, Zoom, or anything else that plays on this computer. What you say is kept apart from what the others say. Headphones give the best result.' })]),
      ...lines.map(row), ...Object.values(live).filter(Boolean).map((x) => { const n = row(x); n.classList.add('live'); return n; }),
      ...(lines.length ? [el('div', { className: 'call-actions' }, button('Add to message', () => guard(async () => { await save(); attach(path); })), button('Copy', () => clipboard().writeText(transcript(lines, started))), button('Show file', () => guard(async () => { await save(); await reveal(path); })), ...(state === 'off' ? [button('Delete', drop)] : []))] : []));
    if (follow) log.scrollTop = log.scrollHeight;
  }
  async function save() { clearTimeout(saving); saving = null; if (lines.length) path = await invoke('save_transcript', { name, text: transcript(lines, started) }); }
  /** Saved along the way, so nothing is lost when the app closes. */
  const soon = () => { saving ??= setTimeout(() => save().catch(() => {}), 5000); };
  async function drop() {
    if (!await confirmAction('Delete this transcript?', 'The saved file is deleted too.', 'Delete')) return;
    clearTimeout(saving); saving = null;
    if (path) await guard(() => invoke('delete_transcript', { name }));
    lines = []; path = null;
    drawBar(); draw();
  }

  async function start() {
    if (state !== 'off') return;
    const mic = el('input', { type: 'checkbox', checked: true }), yes = await confirmAction('Write down this call?', [
      'Everything this computer plays, and your microphone, is sent to Google while this is on. Google returns the text. That includes music, videos and notifications.',
      'The others do not see that you are doing this. Ask them first; in many places that is required.', el('label', { className: 'check' }, mic, ' Also write down what I say')], 'Start', false);
    if (!yes) return;
    if (saving) await save().catch(() => {});
    lines = []; path = null; warning = ''; started = Date.now(); live.me = live.others = null;
    const d = new Date(started);
    name = `Call ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
    state = 'starting';
    drawBar(); draw();
    const output = new Channel();
    output.onmessage = (m) => {
      if (m.listening && state === 'starting') { state = 'on'; drawBar(); }
      if (m.note === 'no-microphone') { warning = 'No microphone could be used, so only the others are written down until it is back.'; draw(); }
      if (m.note === 'microphone-back') { warning = ''; draw(); }
      if (m.line) { join(lines, { who: m.who, text: m.line, at: Date.now() }); live[m.who] = null; soon(); draw(); }
      if (m.interim !== undefined) { live[m.who] = m.interim ? { who: m.who, text: m.interim, at: live[m.who]?.at ?? Date.now() } : null; draw(); }
      if (m.error) warning = PROBLEMS[m.error] ?? `Speech recognition stopped: ${m.error}`;
      if (m.ended) { state = 'off'; live.me = live.others = null; drawBar(); draw(); save().catch(() => {}); }
    };
    try { await invoke('start_call', { lang: language(), microphone: mic.checked, output }); } catch (error) { state = 'off'; drawBar(); draw(); guard(() => { throw error; }); }
  }
  function stop() { if (state === 'off' || state === 'stopping') return; state = 'stopping'; drawBar(); invoke('stop_call'); }

  drawBar(); draw();
  return { node, start, stop, on: () => state !== 'off', refresh: () => { drawBar(); draw(); } };
}
