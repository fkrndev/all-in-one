// Halaman pengaturan.
import { el } from './render.js';
import { icon } from './icons.js';
import { agent } from './agents.js';
import { RINGTONES } from './sounds.js';

export const DEFAULTS = { sound: true, toast: true, repeat: true, ringtone: 'horizon', volume: 0.8 };

export function settings({ get, set, preview, continues, setContinues, zoom, setZoom }) {
  const item = (title, detail, control) => el('div', { className: 'item' }, el('div', {}, el('strong', { textContent: title }), el('p', { textContent: detail })), control);
  const toggle = (label, now, change) => {
    const b = el('button', { className: 'switch', role: 'switch', ariaLabel: label, ariaChecked: String(now()) });
    b.onclick = () => { change(!now()); b.ariaChecked = String(now()); sync(); };
    return b;
  };
  const option = (title, detail, key) => item(title, detail, toggle(title, () => get(key), (v) => set(key, v)));

  const tunes = Object.entries(RINGTONES).map(([id, r]) => {
    const row = el('label', { className: 'tune' }), radio = el('input', { type: 'radio', name: 'ringtone', value: id, checked: get('ringtone') === id });
    radio.onchange = () => { set('ringtone', id); preview('urgent', id); };
    const listen = (kind, text) => el('button', { type: 'button', title: `Play the ${text.toLowerCase()} sound`, onclick: (e) => { e.preventDefault(); preview(kind, id); } }, icon('play'), text);
    row.append(radio, el('span', { className: 'about' }, el('strong', { textContent: r.name }), el('small', { textContent: r.about })), listen('urgent', 'Urgent'), listen('done', 'Done'));
    return row;
  });
  const volume = el('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: get('volume'), ariaLabel: 'Volume' });
  volume.onchange = () => { set('volume', Number(volume.value)); preview('done'); };
  const size = el('div', { className: 'stepper' }), showSize = () => size.replaceChildren(
    el('button', { textContent: '−', ariaLabel: 'Smaller', onclick: () => { setZoom(zoom() - 0.1); showSize(); } }), `${Math.round(zoom() * 100)}%`,
    el('button', { textContent: '+', ariaLabel: 'Larger', onclick: () => { setZoom(zoom() + 0.1); showSize(); } }));
  showSize();

  const sounds = el('fieldset', { className: 'tunes' }, el('legend', { textContent: 'Ringtone' }), ...tunes);
  function sync() { sounds.disabled = volume.disabled = !get('sound'); }
  sync();

  return el('div', { className: 'page settings' }, el('h2', { textContent: 'Settings' }),
    el('h3', { textContent: 'Sound and notifications' }),
    option('Alarm sound', `Rings when ${agent.name} needs you, and once when a task is finished.`, 'sound'),
    sounds,
    item('Volume', 'Your Windows volume applies on top of this.', volume),
    option('Keep ringing when it is urgent', `Permission, questions and errors ring until you open Duet, for up to 5 minutes.`, 'repeat'),
    option('Windows notifications', 'Shown when Duet is not in front. Click one to open its session.', 'toast'),
    el('h3', { textContent: 'General' }),
    item('Continue when background commands finish', `Tells ${agent.name} the result so it can continue on its own. Each time uses one turn.`, toggle('Continue when background commands finish', continues, setContinues)),
    item('Interface size', 'You can also use Ctrl + and Ctrl −.', size));
}
