// Forms in the conversation. Answers go back to the agent as a message, but what is secret goes from the form into an .env file: never into a
// message, a log or this module's state.
import { el } from './render.js';
import { icon } from './icons.js';
import { dialog } from './ui.js';
import { AUTO } from './tasks.js';

export const TOOLS = ['ask_env', 'ask_form'];
export const FILLED = 'The user answered your card for environment variables.', SENT = 'The user answered your form.';
const KINDS = ['text', 'long', 'number', 'date', 'choice', 'check', 'secret'];
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The variables an agent asked for, or a sentence that says what is wrong. */
export function wanted(list) {
  if (!Array.isArray(list) || !list.length || list.length > 20) return 'Name 1 to 20 variables.';
  const out = list.map((x) => ({ name: String(x?.name ?? '').trim(), about: String(x?.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), secret: x?.secret !== false }));
  const bad = out.find((x) => !NAME.test(x.name));
  if (bad) return `“${bad.name}” is not a name for an environment variable.`;
  return new Set(out.map((x) => x.name)).size === out.length ? out : 'Name every variable once.';
}
/** The fields of a form an agent designed, or a sentence that says what is wrong. */
export function fieldsOf(list) {
  if (!Array.isArray(list) || !list.length || list.length > 20) return 'Give 1 to 20 fields.';
  const words = (x, most) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
  const out = list.map((x) => ({ name: String(x?.name ?? '').trim(), label: words(x?.label, 120), about: words(x?.description, 300), kind: x?.type ?? 'text', options: Array.isArray(x?.options) ? x.options.map((o) => words(o, 200)).filter(Boolean).slice(0, 100) : [], value: x?.value, required: x?.required === true }));
  const bad = out.find((x) => !NAME.test(x.name));
  if (bad) return `“${bad.name}” cannot be used as a name. Use letters, digits and _.`;
  const odd = out.find((x) => !x.label || !KINDS.includes(x.kind) || (x.kind === 'choice' && x.options.length < 2));
  if (odd) return `The field ${odd.name} needs a label, a known type, and at least 2 options when it is a choice.`;
  return new Set(out.map((x) => x.name)).size === out.length ? out : 'Give every field a name of its own.';
}
const count = (names) => (names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and '));

/** One field: its node, the control that gets the focus, and `read()`, which gives `{ value }`, `{ empty }` or `{ wrong }`. */
function control(x, set) {
  const label = x.label ?? x.name, base = { ariaLabel: label, autocomplete: 'off' };
  if (x.kind === 'check') {
    const box = el('input', { type: 'checkbox', checked: x.value === true || x.value === 'true', ...base });
    return { node: el('label', { className: 'env-check' }, box, el('span', {}, label, ...(x.about ? [el('small', { textContent: x.about })] : []))), focus: box, read: () => ({ value: box.checked }) };
  }
  const first = x.value == null || x.kind === 'secret' ? '' : String(x.value).slice(0, 5000);
  const input = x.kind === 'choice' ? el('select', base, ...(x.options.includes(first) ? [] : [el('option', { value: '', textContent: 'Choose…' })]), ...x.options.map((o) => el('option', { value: o, textContent: o, selected: o === first })))
    : x.kind === 'long' ? el('textarea', { rows: 4, value: first, ...base })
      : el('input', { type: { secret: x.shown ? 'text' : 'password', date: 'date' }[x.kind] ?? 'text', inputMode: x.kind === 'number' ? 'decimal' : '', value: first, spellcheck: false, placeholder: x.kind === 'secret' ? (set ? 'Already set. Leave empty to keep it' : 'Value') : '', ...base });
  const parts = [input];
  if (x.kind === 'secret') {
    const show = el('button', { type: 'button', className: 'tool-button', title: 'Show', ariaLabel: 'Show the value', ariaPressed: String(Boolean(x.shown)) }, icon('eye'));
    show.onclick = () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; show.ariaPressed = String(on); input.focus(); };
    parts.push(show);
  }
  const read = () => {
    const value = x.kind === 'secret' ? input.value : input.value.trim();
    if (value === '') return x.required && !set ? { wrong: `Fill in “${label}”.` } : { empty: true };
    if (x.kind !== 'number') return { value };
    const number = Number(/^-?\d+,\d+$/.test(value) ? value.replace(',', '.') : value);
    return Number.isFinite(number) ? { value: number } : { wrong: `“${label}” must be a number.` };
  };
  return { input, focus: input, read, node: el('div', { className: 'env-row' }, el('strong', { className: x.label ? 'worded' : '', textContent: label }, ), ...(x.about ? [el('small', { textContent: x.about })] : []), el('div', { className: 'env-value' }, ...parts)) };
}

/** The form. The result is `{ values, secret, ignore }` or null. Without `list` the user names the variables. */
function ask({ title, intro, file, list, about, send = 'Save' }) {
  return dialog((form, done) => {
    const rows = [], fields = el('div', { className: 'env-fields' }), problem = el('p', { className: 'env-problem', role: 'alert', hidden: true }), secrets = !list || list.some((x) => x.kind === 'secret'), plain = list?.some((x) => x.kind !== 'secret');
    function own() {
      const name = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'NAME', ariaLabel: 'Name', className: 'env-name' }), c = control({ name: 'Value', kind: 'secret' }, false);
      // A line such as NAME=value can be pasted as a whole.
      name.onpaste = (e) => { const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/.exec(e.clipboardData.getData('text')); if (m) { e.preventDefault(); name.value = m[1]; c.input.value = m[2].replace(/^(['"])(.*)\1$/, '$2'); c.focus.focus(); } };
      c.node.firstChild.replaceWith(name);
      fields.append(c.node);
      rows.push({ kind: 'secret', name: () => name.value.trim(), read: c.read });
      return name;
    }
    for (const x of list ?? []) { const c = control(x, about?.set.includes(x.name)); fields.append(c.node); rows.push({ kind: x.kind, name: () => x.name, read: c.read, focus: c.focus }); }
    const first = list ? rows[0].focus : own();
    const hide = el('input', { type: 'checkbox', checked: true }), fail = (text) => { problem.textContent = text; problem.hidden = false; };
    form.onsubmit = (e) => {
      e.preventDefault();
      const values = {}, secret = {};
      for (const r of rows) {
        const name = r.name(), got = r.read();
        if (got.wrong) return fail(got.wrong);
        // Left empty: what is in the file stays, and an unused row does not count.
        if (got.empty && (list || !name)) continue;
        if (!NAME.test(name)) return fail(name ? `“${name}” cannot be used as a name. Use letters, digits and _.` : 'Give the value a name.');
        (r.kind === 'secret' ? secret : values)[name] = got.value ?? '';
      }
      if (!Object.keys(values).length && !Object.keys(secret).length) return fail('Fill in at least one value.');
      done({ values, secret, ignore: Boolean(about) && !about.ignored && hide.checked });
    };
    form.classList.add('env-form');
    form.append(el('span', { className: 'env-sign' }, icon(secrets && !plain ? 'lock' : 'note')), el('strong', { textContent: title }), el('p', { textContent: intro }), fields,
      ...(list ? [] : [el('button', { type: 'button', className: 'env-more', onclick: () => own().focus() }, icon('plus'), 'Another variable')]),
      ...(!about ? [] : about.tracked ? [el('p', { className: 'env-problem', textContent: `Git already tracks ${file}, so these values would end up in your next commit.` })] : about.ignored ? [] : [el('label', {}, hide, `Add ${file} to .gitignore, so it is not committed`)]),
      problem, ...(secrets ? [el('p', { className: 'fine', textContent: `${plain ? 'Hidden fields go' : 'What you type goes'} straight into ${file} and ${plain ? 'are' : 'is'} not sent to the model. An agent could still read the file itself.` })] : []), ...(plain ? [el('p', { className: 'fine', textContent: `${secrets ? 'All other answers' : 'Your answers'} are sent to the agent, so do not put passwords there.` })] : []),
      el('div', { className: 'buttons' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(null) }), el('button', { type: 'submit', className: 'primary', textContent: send })));
    setTimeout(() => first.focus());
  });
}

/** `card(s, parts)` shows a card in the conversation and gives `{ done(text), gone(text) }`; `nudge(s, text)` tells the agent. */
export function environment({ find, invoke, card, nudge, nameOf, notify, answered, saved, guard }) {
  const say = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });
  /** Opens the form and saves what is secret. The result is `{ values, saved }`, where `saved` holds only names, or null. */
  async function fill(folder, file, list, words) {
    const names = list?.filter((x) => x.kind === 'secret').map((x) => x.name), about = !names || names.length ? await invoke('env_about', { folder, file, names: names ?? [] }) : null;
    const answer = await ask({ file, list, about, ...words });
    if (!answer) return null;
    const { values, ignore } = answer, stored = Object.keys(answer.secret);
    if (stored.length) { try { await invoke('env_save', { folder, file, values: answer.secret, ignore }); } finally { answer.secret = null; } saved(); }
    return { values, saved: stored };
  }

  /** A card that waits for the user. `finish(got)` gives what the card says and what the agent hears. */
  function wait(s, { title, detail, file, list, words, finish, refused, sign }) {
    let open = true;
    const end = (text) => { open = false; answered(s); nudge(s, text); };
    const shown = card(s, { title, detail, file, sign,
      add: () => guard(async () => {
        if (!open) return;
        const got = await fill(s.cwd, file, list, words);
        if (!got || !open) return;
        const [label, text] = finish(got);
        shown.done(label);
        end(text);
      }),
      skip() { if (!open) return; shown.gone('Not now'); end(refused); } });
    notify(s, title);
  }

  async function variables(s, args, file) {
    const list = wanted(args.variables), why = String(args.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (typeof list === 'string') return say(list, true);
    const names = list.map((x) => x.name), head = `${AUTO} ${FILLED}\n\nFile: ${file}\n`;
    await invoke('env_about', { folder: s.cwd, file, names });
    wait(s, { title: count(names), detail: why || `For ${file}`, file, sign: 'lock', list: list.map((x) => ({ name: x.name, about: x.about, kind: 'secret', shown: !x.secret })), words: { title: 'Environment variables', intro: `${nameOf(s)} asked for them. They are saved in ${file}.` },
      finish({ saved: got }) { const missing = names.filter((x) => !got.includes(x)); return [`Saved in ${file}`, `${head}Saved: ${got.join(', ')}${missing.length ? `\nLeft as they were: ${missing.join(', ')}` : ''}\n\nGo on with the task. Do not open the file to look at the values.`]; },
      refused: `${head}The user does not want to fill them in now. Go on without them if you can, and say what does not work until then.` });
    return say(`The user sees a card for ${names.join(', ')} in ${file}. End your turn now. You get a message here when it is saved or declined.`);
  }

  async function form(s, args, file) {
    const list = fieldsOf(args.fields), title = String(args.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100), why = String(args.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (typeof list === 'string') return say(list, true);
    if (!title) return say('Give the form a title.', true);
    const hidden = list.filter((x) => x.kind === 'secret').map((x) => x.name), head = `${AUTO} ${SENT}\n\nForm: ${title}\n`;
    if (hidden.length) await invoke('env_about', { folder: s.cwd, file, names: hidden });
    wait(s, { title, detail: why || `${list.length} fields`, file, sign: hidden.length === list.length ? 'lock' : 'note', list, words: { title, intro: why || `${nameOf(s)} needs this from you.`, send: 'Send' },
      finish({ values, saved: got }) {
        const empty = list.map((x) => x.name).filter((x) => !(x in values) && !got.includes(x));
        return ['Sent', `${head}Sent: yes\n\nAnswers:\n${JSON.stringify(values, null, 2)}${got.length ? `\n\nSaved in ${file} without showing you the values: ${got.join(', ')}` : ''}${empty.length ? `\n\nLeft empty: ${empty.join(', ')}` : ''}\n\nGo on with the task.`];
      },
      refused: `${head}Sent: no\n\nThe user does not want to fill it in now. Go on without it if you can, or ask in the conversation what they prefer.` });
    return say(`The user sees your form “${title}”. End your turn now. You get a message here when it is sent or declined.`);
  }

  return {
    async answer({ caller, tool, args = {} }) {
      const s = find(caller);
      if (!s) return say('This session is not open in All in One Code.', true);
      const file = String(args.file ?? '').trim().replaceAll('\\', '/') || '.env';
      return tool === 'ask_form' ? form(s, args, file) : variables(s, args, file);
    },
    /** From the menu, without an agent. */
    add: (folder) => guard(async () => { if (folder) await fill(folder, '.env', null, { title: 'Environment variables', intro: 'They are saved in .env, in this project.' }); }),
  };
}
