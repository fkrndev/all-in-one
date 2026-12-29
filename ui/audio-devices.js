// Windows endpoint IDs survive a restart. Labels are only for display.
import { el } from './render.js';
import { form } from './ui.js';

export function audioDevices({ invoke, store, guard, button, restart }) {
  const initial = () => ({ id: '', name: 'Windows default' });
  const saved = { source: initial(), input: initial(), output: initial(), ...store.get('audio-devices', {}) };
  const describe = (which) => which === 'source' && saved.source.id.startsWith('output:') ? 'Computer audio \u00b7 ' + saved.source.name : saved[which].name;
  function refresh() {
    button.title = button.ariaLabel = 'Dictation source: ' + describe('source');
    button.classList.toggle('playback', saved.source.id.startsWith('output:'));
    for (const b of document.querySelectorAll('[data-audio-choice]')) b.textContent = b.title = describe(b.dataset.audioChoice);
  }
  async function edit(which) {
    const { inputs, outputs } = await invoke('audio_devices');
    const choices = new Map();
    function field(key, title) {
      const select = el('select', { ariaLabel: title });
      choices.set(key, select);
      function group(label, list, prefix) {
        const options = [initial(), ...list].map(({ id, name }) => el('option', { value: prefix + id, textContent: name }));
        select.append(el('optgroup', { label }, ...options));
      }
      if (key !== 'output') group('Microphones', inputs, '');
      if (key !== 'input') group(key === 'source' ? 'Computer audio (what plays on this output)' : 'Speakers and headphones', outputs, key === 'source' ? 'output:' : '');
      const previous = saved[key];
      if (![...select.options].some((o) => o.value === previous.id)) {
        select.append(el('option', { value: previous.id, textContent: previous.name + ' (disconnected)', disabled: true }));
      }
      select.value = previous.id;
      return el('label', { className: 'audio-choice' }, title, select);
    }
    const dictating = which === 'source';
    const fields = dictating ? [field('source', 'Dictation source')] : [field('input', 'Microphone'), field('output', 'Speaker or headphones')];
    const info = dictating ? 'Choose a microphone or transcribe playback from one output. Switching briefly restarts dictation and keeps your text.'
      : 'Changes apply to this call and future WhatsApp calls. A disconnected device stays selected until you reconnect it or choose another.';
    if (!await form(dictating ? 'Dictation audio' : 'WhatsApp call audio', [...fields, el('p', { textContent: info })], 'Apply')) return;
    const updated = { ...saved };
    for (const [key, select] of choices) {
      const selected = select.selectedOptions[0];
      if (selected && !selected.disabled) updated[key] = { id: selected.value, name: selected.textContent };
    }
    const changed = updated.source.id !== saved.source.id;
    if (!dictating) await apply(updated);
    Object.assign(saved, updated);
    store.set('audio-devices', saved);
    refresh();
    if (changed) restart();
  }
  const apply = ({ input, output }) => invoke('phone_devices', { input: input.id, output: output.id });
  button.onclick = () => guard(() => edit('source'));
  refresh();
  return {
    source: () => saved.source.id,
    input: () => saved.input.id,
    restore: () => apply(saved),
    call: () => edit('call'),
    control(key) {
      const b = el('button', { type: 'button', className: 'audio-pref', title: describe(key), textContent: describe(key), onclick: () => guard(() => edit(key)) });
      b.dataset.audioChoice = key;
      return b;
    },
  };
}
