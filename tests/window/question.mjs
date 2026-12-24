import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test q'), { until, js, id, key, type, shot, idle, text } = h, send = async (t) => { await type(t); await key('Enter'); };
const pick = (label) => js(`[...document.querySelectorAll('.answer')].find((a) => a.textContent.startsWith(${JSON.stringify(label)})).querySelector('input').click()`), submit = `document.querySelector('.question .primary')`;
await h.run(async () => {
  await send('CHOOSE'); await until('question card', `document.querySelectorAll('.question fieldset').length === 3 && ${submit}.disabled && /Waiting for your answer/.test(document.querySelector('.status').innerText)`);
  await pick('SQLite'); await until('everything required comes first', `${submit}.disabled`); await pick('Login'); await pick('Email'); await until('ready to send', `!${submit}.disabled`); await shot('question');
  await js(`${submit}.click()`); await until('the answer reaches Devin', `${idle} && ${text}.includes('{"action":"accept","content":{"db":"sq","extras":["auth","mail"]}}') && !document.querySelector('.question')`); await until('noted in the conversation', `/You answered: SQLite · Login, Email/.test(document.querySelector('.log').innerText)`);
  await send('CHOOSE'); await until('the card again', `!!document.querySelector('.question')`); await js(`[...document.querySelectorAll('.question button')].find((b) => b.textContent === 'Skip').click()`); await until('Skip', `${idle} && ${text}.includes('"decline"')`);
  await send('CHOOSE'); await until('a third card', `!!document.querySelector('.question')`); await js(`${id('send')}.click()`); await until('Stop cancels the question', `${idle} && ${text}.includes('"cancel"') && !document.querySelector('.question')`);
});
