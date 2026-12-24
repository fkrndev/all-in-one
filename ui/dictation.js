// Dikte: ucapan menjadi teks di kotak pesan. Pengenalnya Google Chrome tanpa jendela, dijalankan dari Rust.
const { invoke, Channel } = window.__TAURI__.core;

export const LANGUAGES = [['id-ID', 'Bahasa Indonesia'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['jv-ID', 'Basa Jawa'], ['ms-MY', 'Bahasa Melayu'], ['ja-JP', '日本語'], ['cmn-Hans-CN', '普通话'], ['es-ES', 'Español'], ['ar-SA', 'العربية']];

const PROBLEMS = {
  start: 'Dictation could not start. Check that Google Chrome opens normally, then try again.',
  'audio-capture': 'No microphone was found. Connect one, then try again.',
  'not-allowed': 'Windows is blocking the microphone. Allow it for desktop apps in Settings > Privacy & security > Microphone.',
  'service-not-allowed': 'Chrome does not allow speech recognition on this computer.',
  network: 'Speech recognition needs the internet, and Google could not be reached.',
  'language-not-supported': 'Google does not support this language. Choose another one in Settings.',
};

/** Menyisipkan hasil dikte di antara teks yang sudah ada, dengan spasi seperlunya. */
export function place(before, spoken, after) {
  if (!spoken) return { value: before + after, caret: before.length };
  const start = before + (before && !/\s$/.test(before) ? ' ' : '') + spoken;
  return { value: start + (after && !/^\s/.test(after) ? ' ' : '') + after, caret: start.length };
}

export function dictation({ button, input, updated, language, agreed, failed }) {
  let state = 'off', turn = 0, around = ['', ''];

  function show(next) {
    state = next;
    button.dataset.state = next;
    button.ariaPressed = String(next !== 'off');
    button.title = button.ariaLabel = { off: 'Dictate (Ctrl+M)', starting: 'Starting the microphone…', on: 'Listening. Click to finish (Esc)', stopping: 'Finishing…' }[next];
    // Selama dikte, teksnya ditulis ulang terus, jadi ketikan akan tertimpa.
    input.readOnly = next !== 'off';
  }

  function write(spoken) {
    const { value, caret } = place(around[0], spoken, around[1]);
    input.value = value;
    input.setSelectionRange(caret, caret);
    updated();
  }

  async function start() {
    if (state !== 'off' || input.disabled || !await agreed()) return;
    const mine = ++turn;
    around = [input.value.slice(0, input.selectionStart), input.value.slice(input.selectionEnd)];
    show('starting');
    input.focus();
    const output = new Channel();
    output.onmessage = (m) => {
      if (mine !== turn) return;
      if (m.listening && state === 'starting') show('on');
      if (m.text !== undefined) write([m.text, m.interim].filter(Boolean).join(' '));
      if (m.error) failed(PROBLEMS[m.error] ?? `Dictation stopped: ${m.error}`);
      if (m.ended) { show('off'); input.focus(); }
    };
    try { await invoke('start_dictation', { lang: language(), output }); } catch (error) { if (mine === turn) show('off'); failed(String(error)); }
  }

  function stop() {
    if (state === 'off' || state === 'stopping') return;
    show('stopping');
    invoke('stop_dictation').catch(failed);
  }

  button.onclick = () => (state === 'off' ? start() : stop());
  // Didahulukan dari tombol lain: Esc di sini tidak boleh ikut menghentikan agent, dan Enter tidak boleh mengirim separuh kalimat.
  addEventListener('keydown', (e) => {
    if (state === 'off' || (e.key !== 'Escape' && !(e.key === 'Enter' && e.target === input))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    stop();
  }, { capture: true });
  show('off');
  return { toggle: () => button.click(), stop, active: () => state !== 'off' };
}
