// Dictation: speech becomes text in the message box. The recognizer is Google Chrome without a window, run from Rust.
import { wave } from './wave.js';

const { invoke, Channel } = window.__TAURI__.core;

export const LANGUAGES = [['id-ID', 'Bahasa Indonesia'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['jv-ID', 'Basa Jawa'], ['ms-MY', 'Bahasa Melayu'], ['ja-JP', '日本語'], ['cmn-Hans-CN', '普通话'], ['es-ES', 'Español'], ['ar-SA', 'العربية']];

const PROBLEMS = {
  start: 'Dictation could not start. Check that Google Chrome opens normally, then try again.',
  'audio-capture': 'No microphone was found. Connect one, then try again.',
  'not-allowed': 'The microphone could not be used, although Windows allows it. Close other programs that use it, then try again.',
  'in-use': 'Another program keeps the microphone to itself. Close it there, then try again.',
  'no-start': 'The microphone did not start. Try again, or choose another one.',
  'service-not-allowed': 'Chrome does not allow speech recognition on this computer.',
  network: 'Speech recognition needs the internet, and Google could not be reached.',
  'language-not-supported': 'Google does not support this language. Choose another one in Settings.',
};

/** Inserts what was dictated between the existing text, with spaces where needed. */
export function place(before, spoken, after) {
  if (!spoken) return { value: before + after, caret: before.length };
  const start = before + (before && !/\s$/.test(before) ? ' ' : '') + spoken;
  return { value: start + (after && !/^\s/.test(after) ? ' ' : '') + after, caret: start.length };
}

/** `blocked()`: Windows itself does not allow the microphone, which has its own way out. */
export function dictation({ button, box, canvas, input, updated, language, source = () => '', local = () => false, agreed, failed, blocked }) {
  let state = 'off', turn = 0, around = ['', ''], then = null;
  const sound = wave(canvas);

  function show(next) {
    const before = state;
    state = next;
    button.dataset.state = next;
    button.ariaPressed = String(next !== 'off');
    button.title = button.ariaLabel = { off: 'Dictate (Ctrl+M)', starting: 'Starting the microphone…', on: 'Listening. Click to finish (Esc)', stopping: 'Finishing…' }[next];
    // During dictation the text is written again and again, so typing would be overwritten.
    input.readOnly = next !== 'off';
    // The text moves above the wave, so its height changes.
    box.classList.toggle('dictating', next !== 'off');
    if (next === 'off') sound.stop(); else sound.start();
    if ((next === 'off') !== (before === 'off')) updated();
  }

  function write(spoken) {
    const { value, caret } = place(around[0], spoken, around[1]);
    input.value = value;
    input.setSelectionRange(caret, caret);
    updated();
  }

  async function start() {
    const selected = source();
    if (state !== 'off' || input.disabled || !await agreed(selected) || state !== 'off' || input.disabled || selected !== source()) return;
    const mine = ++turn;
    around = [input.value.slice(0, input.selectionStart), input.value.slice(input.selectionEnd)];
    then = null;
    show('starting');
    input.focus();
    const output = new Channel();
    output.onmessage = (m) => {
      if (mine !== turn) return;
      if (m.level !== undefined) return sound.push(m.level);
      if (m.listening && state === 'starting') show('on');
      if (m.text !== undefined) write([m.text, m.interim].filter(Boolean).join(' '));
      if (m.error) then = null;
      if (m.error && selected && ['audio-capture', 'not-allowed'].includes(m.error) && (selected.startsWith('output:') || m.error === 'audio-capture')) {
        failed('The selected audio device is unavailable. Reconnect it or choose another dictation source.');
      } else if (m.error) (m.error === 'not-allowed' ? blocked() : Promise.resolve(false)).catch(() => false).then((handled) => { if (!handled) failed(PROBLEMS[m.error] ?? `Dictation stopped: ${m.error}`); });
      if (m.ended) { show('off'); input.focus(); then?.(); then = null; }
    };
    try { await invoke(local() ? 'start_local_dictation' : 'start_dictation', { lang: language(), source: selected, output }); } catch (error) { if (mine === turn) show('off'); failed(String(error)); }
  }

  /** `after` runs once the last words are there, unless something went wrong. */
  function stop(after = null) {
    if (state === 'off') return;
    then = after;
    if (state === 'stopping') return;
    show('stopping');
    invoke('stop_dictation').catch(failed);
  }

  button.onclick = () => (state === 'off' ? start() : stop());
  // Comes before other keys: Esc must not also stop the agent here, and Enter must not send half a sentence.
  addEventListener('keydown', (e) => {
    if (state === 'off' || e.target.closest?.('dialog') || (e.key !== 'Escape' && !(e.key === 'Enter' && e.target === input))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  }, { capture: true });
  show('off');
  return { toggle: () => button.click(), stop, restart: () => { if (state === 'on' || state === 'starting') stop(start); }, active: () => state !== 'off' };
}
