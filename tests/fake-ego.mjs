// A stand-in for ego lite's command: runs the script it gets, with just enough of a browser to read `<p>` elements of a page.
// Like the real one, it only prints when the script has ended.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const file = join(tmpdir(), `fake-ego-${process.pid}.mjs`);
let html = '', url = '';
const load = async (to) => { const r = await fetch(to); url = r.url; html = await r.text(); };
const page = {
  goto: load, reload: () => load(url),
  async evaluate(run, input) {
    const found = async () => [...(await (await fetch(url)).text()).matchAll(/<p( id="\w+")?>(.*?)<\/p>/g)].map((m) => ({ id: m[1], innerText: m[2] }));
    const all = await found(), was = [globalThis.document, globalThis.location];
    Object.assign(globalThis, { location: new URL(url), document: { body: { innerText: all.map((x) => x.innerText).join('\n') }, querySelectorAll: (q) => all.filter((x) => x.id === ` id="${q.slice(1)}"`) } });
    try { return run(input); } finally { Object.assign(globalThis, { document: was[0], location: was[1] }); }
  },
};
globalThis.createTaskSpace = async () => ({ page: () => page, finish: async () => { if (process.env.FAKE_EGO_LOG) writeFileSync(process.env.FAKE_EGO_LOG, 'closed'); } });
writeFileSync(file, readFileSync(0, 'utf8'));
try { await import(pathToFileURL(file)); } finally { rmSync(file, { force: true }); }
