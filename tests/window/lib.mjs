import { launch } from './cdp.mjs';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
export async function start(name) {
  const [exe, dir] = process.argv.slice(2), repo = `${dir}\\${name}`;
  rmSync(repo, { recursive: true, force: true }); mkdirSync(repo + '\\src', { recursive: true });
  writeFileSync(repo + '\\note me.txt', 'zebra first\n'); writeFileSync(repo + '\\src\\app.js', 'let a = 1;\nlet b = 2;\n');
  for (const c of ['init -q -b main', 'add .', '-c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -qm initial']) execSync('git ' + c, { cwd: repo, stdio: 'ignore' });
  const w = await launch(exe, repo, dir);
  const id = (x) => `document.getElementById('${x}')`;
  // Only sessions in the test folder may be touched.
  const mine = `[...document.querySelectorAll('#sessions section')].find((s) => s.querySelector('.name').title.toLowerCase() === ${JSON.stringify(repo.toLowerCase())})`;
  const h = { ...w, repo, dir, id, mine,
    idle: `${id('send')}.dataset.stops === 'false' && !document.querySelector('.status')`,
    text: `[...document.querySelectorAll('.agent')].map((x) => x.textContent).join(' ')`,
    allow: `(document.querySelector('.ask .primary')?.click(), true)`,
    click: (sel) => w.js(`document.querySelector(${JSON.stringify(sel)}).click()`),
    type: async (text) => { await w.js(`${id('input')}.focus()`); await w.cdp('Input.insertText', { text }); },
    key: async (key, code = key, modifiers = 0) => { const k = { key, code, modifiers, windowsVirtualKeyCode: { Enter: 13, Tab: 9, Escape: 27, k: 75, n: 78, b: 66 }[key] }; await w.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k }); await w.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); },
    item: (label) => w.js(`[...document.querySelectorAll('.menu button, .dialog button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`),
    /** Opens a section of Settings, and for Providers one agent. */
    async settings(section, agent) {
      const press = (box, name) => w.js(`[...document.querySelectorAll('${box} button')].find((b) => (b.querySelector('strong') ?? b).textContent === ${JSON.stringify(name)}).click()`);
      if (!await w.js(`!!document.querySelector('.page.settings')`)) await w.js(`${id('open-settings')}.click()`);
      await press('.settings-list', section);
      if (agent) await press('.provider-list', agent);
    },
    async clean() {
      for (let i = 0; i < 6; i++) {
        if (!await w.js(`!!(${mine})?.querySelector('li .act')`)) break;
        await w.js(`(${mine}).querySelector('li .act').click()`); await h.item('Delete'); await new Promise((r) => setTimeout(r, 200)); await w.js(`document.querySelector('.dialog .danger-fill').click()`); await new Promise((r) => setTimeout(r, 1300));
      }
      return w.js(`(${mine})?.querySelectorAll('li').length ?? 0`);
    },
    async run(steps) {
      let code = 0;
      try { await w.until('quiet', `(['volume', 'toast'].forEach((k) => localStorage.setItem('notify-' + k, k === 'volume' ? '0' : 'false')), true)`); await w.until('ready', `!${id('input')}.disabled && !!document.querySelector('#options .model')`); await steps(); } catch (e) { code = 1; console.log(String(e.message)); await w.shot('failed-' + name.replace(/ /g, '')); }
      if (!await w.js(h.idle)) { await w.js(`${id('input')}.value=''; ${id('send')}.click()`); await new Promise((r) => setTimeout(r, 1500)); }
      console.log('test sessions left:', await h.clean().catch((e) => e.message), '| error console:', w.errors, '| exit', await w.close());
      process.exit(code || w.errors.length);
    } };
  return h;
}

/** One request to one of the app's built-in MCP servers, the way agents send it. The configuration of Devin has a list of headers, that of Claude an object. */
export async function ask({ url, headers }, method, params = {}) {
  const more = Array.isArray(headers) ? Object.fromEntries(headers.map((x) => [x.name, x.value])) : headers;
  const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...more }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), text = await answer.text();
  const m = JSON.parse(answer.headers.get('content-type') === 'text/event-stream' ? text.match(/^data: (.*)$/m)[1] : text);
  return m.result ?? m.error;
}
/** Uses the tools of such a server. */
export const connect = (server) => async (name, args) => { const x = await ask(server, 'tools/call', { name, arguments: args }); return { bad: x.isError, text: x.content.map((c) => c.text).join('') }; };
/** The newest configuration of Claude in this project that has the server. */
export function claudeServer(name, repo) {
  const dir = `${process.env.LOCALAPPDATA}\\local.duet.app\\servers`, project = `?project=${basename(repo).replaceAll(' ', '%20')}`;
  return readdirSync(dir).map((f) => `${dir}\\${f}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs).map((f) => JSON.parse(readFileSync(f, 'utf8')).mcpServers[name]).find((x) => x?.url?.endsWith(project));
}
