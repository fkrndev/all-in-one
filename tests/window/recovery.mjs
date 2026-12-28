// Exercise the real prompt path, ACP usage updates, storage and MCP, without a provider account.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { start, connect } from './lib.mjs';

const h = await start('test recovery'), { js, until, idle, type, key, text, mine } = h;
const first = 'jangan rilis zebra', ready = "!document.querySelector('#input').disabled && !!document.querySelector('#options .model')";
const session = () => Object.values(JSON.parse(readFileSync(process.env.FAKE_DEVIN_STATE, 'utf8'))).find((x) => x.title === first);
const notes = () => session().log.filter((u) => u.sessionUpdate === 'user_message_chunk' && u.content.text?.startsWith('<handoff id="recovery-'));
const send = async (word) => {
  await type(word);
  await key('Enter');
  await until(word, idle + ' && ' + text + '.includes(' + JSON.stringify(word) + ')', 25000);
};
await h.run(async () => {
  await js("localStorage.setItem('agent', JSON.stringify('devin')); localStorage.removeItem('come-back'); location.reload()");
  await new Promise((r) => setTimeout(r, 1000));
  await until('Devin ready', ready, 25000);
  await send(first);
  await send('CONTEXT_FULL');
  await send('CONTEXT_RESET');
  assert.equal(notes().length, 0);
  const app = connect(session().servers.find((x) => x.name === 'app'));
  const hit = await app('recall_session', { query: 'zebra rilis' });
  assert.match(hit.text, /User: "jangan rilis zebra"/);
  assert.doesNotMatch(hit.text, /Thinking about it/);
  await js('location.reload()');
  await new Promise((r) => setTimeout(r, 1200));
  const row = "[...(" + mine + ")?.querySelectorAll('li') ?? []].find((x) => x.innerText.includes('jangan rilis zebra'))";
  await until('saved session', '!!(' + row + ')', 25000);
  await js('(' + row + ").querySelector('button').click()");
  await until('history', ready + ' && ' + text + ".includes('CONTEXT_RESET')", 25000);
  await send('continue-first');
  assert.equal(notes().length, 1);
  const note = notes()[0].content.text;
  assert.match(note, /jangan rilis zebra/);
  assert.doesNotMatch(note, /Thinking about it|continue-first/);
  await send('continue-second');
  assert.equal(notes().length, 1);
  await type('/recover');
  await key('Enter');
  await until('manual recovery', "document.querySelector('#scroll').innerText.includes('with your next message')");
  await send('continue-third');
  assert.equal(notes().length, 2);
  assert.doesNotMatch(notes()[1].content.text, /Session checkpoint[^]*Session checkpoint/);
  console.log('Recovered once after a reset and reload, and once on request.');
  for (const agent of ['Claude', 'Codex']) {
    await h.click('#agent');
    await h.item(agent);
    await until('switch to ' + agent, idle + " && document.querySelector('#agent-name').textContent === '" + agent + "'", 25000);
    await send('RESET_' + agent.toUpperCase());
    await send('CHECK_' + agent.toUpperCase());
    await until('native compaction with original instruction', text + ".includes('checkpoint-" + agent.toLowerCase() + "-ok')", 10000);
  }
});
