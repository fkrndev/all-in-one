import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window ??= { __TAURI__: { core: {} } };
const { briefing, cue, parse, worth, echo, patience, further, quick, byPrice, DEFAULTS } = await import('../ui/assist.js');

test('the agent gets the CV, both languages, and is told not to invent anything', () => {
  const text = briefing({ ...DEFAULTS, cv: 'Five years of React', about: 'Acme, remote', answer: 'en', explain: 'id' });
  assert.match(text, /Five years of React[^]*Acme, remote/);
  assert.match(text, /in English, whatever language they speak[^]*Never invent[^]*T: what A means, in Indonesian/);
  assert.match(text, /word for word[^]*perfect grammar[^]*own line/);
  assert.doesNotMatch(briefing({ ...DEFAULTS, explain: '' }), /^T:/m);
});
test('an answer is read while it arrives, and silence is recognized', () => {
  assert.equal(parse('-'), null);
  assert.equal(parse('Q'), null);
  assert.equal(parse('Q: Nothing new\nA: -\nT: Tunggu.'), null);
  assert.deepEqual(parse('Q: Pengalaman React\nA: I have worked'), { question: 'Pengalaman React', answer: 'I have worked', meaning: '' });
  assert.deepEqual(parse('**Q:** x\n**A:** One.\nTwo.\nT: Satu. Dua.'), { question: 'x', answer: 'One.\nTwo.', meaning: 'Satu. Dua.' });
  assert.equal(parse('I would say yes.').answer, 'I would say yes.');
});
test('only what may need a reply is sent', () => {
  const they = (text) => [{ who: 'others', text }];
  assert.ok(worth(they('Why?')) && worth(they('why')) && worth(they('your rate')) && worth(they('tell me about your last project')) && worth(they('自己紹介をお願いします')));
  assert.ok(!worth(they('okay great')) && !worth([{ who: 'me', text: 'I think that is a good idea?' }]));
  assert.equal(cue([{ who: 'others', text: 'Hi' }, { who: 'me', text: 'Hello' }]), 'Them: Hi\nMe: Hello\n\nWhat do I say now?');
});
test('it waits as long as the sentence needs, and answers the rest of a question that goes on', () => {
  assert.ok(patience('what is your rate') < patience('we have a small team') && patience('we have a small team') < patience('we have a team and'));
  assert.equal(patience('so have you used Rust'), patience('what is your rate'));
  assert.ok(patience('berapa tarif kamu') < patience('kami punya tim kecil yang'));
  assert.ok(further('anything', '') && further('tell me about your last project and the team you had there', 'tell me about your last project'));
  assert.ok(!further('Tell me about your last project.', 'tell me about your last project') && !further("what's your rate", 'what is your rate'));
  assert.equal(quick([['default', ''], ['sonnet', ''], ['haiku', '']]), 'haiku');
});
test('the others heard through the microphone are not taken for the user', () => {
  assert.ok(echo('tell me about last project', 'So tell me about your last project please'));
  assert.ok(!echo('yes sure', 'yes sure') && !echo('I worked on a shop for two years', 'tell me about your last project'));
});
test('free models come first and say so', () => {
  const all = [['a', 'A'], ['b', 'B'], ['c', 'C']], free = { a: false, b: true };
  assert.deepEqual(byPrice(all, (v) => free[v]).map(([label, list]) => [label.split(' ')[0], list.map(([v]) => v).join()]), [['Free', 'b'], ['Uses', 'a'], ['Price', 'c']]);
  assert.deepEqual(byPrice(all, () => undefined), [['', all]]);
});
