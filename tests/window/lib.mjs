import { launch } from './cdp.mjs';
import { execSync, spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
export async function start(name) {
  const [exe, dir] = process.argv.slice(2), repo = `${dir}\\${name}`;
  rmSync(repo, { recursive: true, force: true }); mkdirSync(repo + '\\src', { recursive: true });
  writeFileSync(repo + '\\catatan saya.txt', 'zebra pertama\n'); writeFileSync(repo + '\\src\\app.js', 'let a = 1;\nlet b = 2;\n');
  for (const c of ['init -q -b main', 'add .', '-c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -qm awal']) execSync('git ' + c, { cwd: repo, stdio: 'ignore' });
  const w = await launch(exe, repo, dir);
  const id = (x) => `document.getElementById('${x}')`;
  // Hanya sesi di folder tes yang boleh disentuh.
  const mine = `[...document.querySelectorAll('#sessions section')].find((s) => s.querySelector('.name').title.toLowerCase() === ${JSON.stringify(repo.toLowerCase())})`;
  const h = { ...w, repo, dir, id, mine,
    idle: `${id('send')}.dataset.stops === 'false' && !document.querySelector('.status')`,
    text: `[...document.querySelectorAll('.agent')].map((x) => x.textContent).join(' ')`,
    allow: `(document.querySelector('.ask .primary')?.click(), true)`,
    click: (sel) => w.js(`document.querySelector(${JSON.stringify(sel)}).click()`),
    type: async (text) => { await w.js(`${id('input')}.focus()`); await w.cdp('Input.insertText', { text }); },
    key: async (key, code = key, modifiers = 0) => { const k = { key, code, modifiers, windowsVirtualKeyCode: { Enter: 13, Tab: 9, Escape: 27, k: 75, n: 78, b: 66 }[key] }; await w.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k }); await w.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); },
    item: (label) => w.js(`[...document.querySelectorAll('.menu button, .dialog button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})).click()`),
    async clean() {
      for (let i = 0; i < 6; i++) {
        if (!await w.js(`!!(${mine})?.querySelector('li .act')`)) break;
        await w.js(`(${mine}).querySelector('li .act').click()`); await h.item('Delete'); await new Promise((r) => setTimeout(r, 200)); await w.js(`document.querySelector('.dialog .danger-fill').click()`); await new Promise((r) => setTimeout(r, 1300));
      }
      return w.js(`(${mine})?.querySelectorAll('li').length ?? 0`);
    },
    async run(steps) {
      let code = 0;
      try { await w.until('senyap', `(['volume', 'toast'].forEach((k) => localStorage.setItem('notify-' + k, k === 'volume' ? '0' : 'false')), true)`); await w.until('siap', `!${id('input')}.disabled && !!document.querySelector('#options .model')`); await steps(); } catch (e) { code = 1; console.log(String(e.message)); await w.shot('gagal-' + name.replace(/ /g, '')); }
      if (!await w.js(h.idle)) { await w.js(`${id('input')}.value=''; ${id('send')}.click()`); await new Promise((r) => setTimeout(r, 1500)); }
      console.log('sisa sesi tes:', await h.clean().catch((e) => e.message), '| galat konsol:', w.errors, '| keluar', await w.close());
      process.exit(code || w.errors.length);
    } };
  return h;
}

const children = [];
/** Memakai server MCP bawaan aplikasi seperti yang dilakukan agent. */
export function connect({ command, args, env: more }) {
  const p = spawn(command, args, { env: { ...process.env, ...more }, windowsHide: true }); children.push(p); let b = '', n = 0; const wait = new Map();
  p.stdout.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); wait.get(m.id)?.(m.result); } });
  return (name, a) => new Promise((r) => { wait.set(++n, (x) => r({ bad: x.isError, text: x.content.map((c) => c.text).join('') })); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: a } })}\n`); });
}
export const disconnect = () => { for (const p of children) p.stdin.end(); };
