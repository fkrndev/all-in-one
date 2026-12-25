// Runs inside ego lite: opens one page in a space of its own, only reads its text, and stops at the first change.
// What it prints only arrives when it ends, so it reports through a file. `ABOUT` is filled in by watch.rs.
const about = ABOUT;
const { appendFile, access } = await import('node:fs/promises');
const say = (kind, text = '') => appendFile(about.log, `${JSON.stringify({ kind, text })}\n`);
const alive = () => { try { process.kill(about.app, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const stopped = async () => !alive() || access(about.stop).then(() => true, () => false);
const second = () => new Promise((done) => setTimeout(done, 1000));
const started = Date.now();
/** Without `until`, every change counts. */
const wanted = about.until ? new RegExp(about.until, 'i') : null;

const task = await createTaskSpace(about.name), page = task.page('p1');
/** Only the site that was named, so a page that leads somewhere else, such as a sign-in page, is not read. */
async function read() {
  const { origin, text } = await look();
  if (origin !== about.origin) throw new Error(`The page leads to ${origin}. Watch that address instead, or let the user sign in first if it asks for that.`);
  return text;
}
const look = () => page.evaluate(({ selector, wanted }) => {
  if (location.origin !== wanted) return { origin: location.origin, text: null };
  const parts = selector ? [...document.querySelectorAll(selector)] : [document.body];
  return { origin: wanted, text: parts.length ? parts.map((x) => x?.innerText ?? '').join('\n').split('\n').map((x) => x.trim()).filter(Boolean).join('\n').slice(0, 200000) : null };
}, { selector: about.selector, wanted: about.origin });
/** Pages load and write in pieces, so a text only counts once it stays the same for a moment. */
async function settled(seconds) {
  let last = await read();
  for (let i = 0; i < seconds && !await stopped(); i++) {
    await second();
    const now = await read();
    if (now !== null && now === last) return now;
    last = now;
  }
  return last;
}
async function watch() {
  await page.goto(about.url);
  const first = await settled(30);
  if (await stopped()) return;
  if (first === null) return say('failed', 'Nothing on the page matches the selector.');
  if (wanted?.test(first)) return say('changed', first);
  // Something may have happened between the last change and now.
  if (!wanted && about.since !== null && first !== about.since) return say('changed', first);
  await say('started', first);
  for (let wrong = 0; ;) {
    for (let i = 0; i < about.every; i++) { if (await stopped()) return; await second(); }
    if (Date.now() - started > about.most * 1000) return say('failed', 'It was watched for a whole day without a change.');
    try {
      if (about.reload) await page.reload();
      const now = await read();
      wrong = 0;
      if (now === null || (wanted ? !wanted.test(now) : now === first)) continue;
      const text = await settled(15);
      if (text !== null && (wanted ? wanted.test(text) : text !== first)) return say('changed', text);
    } catch (e) { if (++wrong === 3) throw e; }
  }
}
try {
  await watch();
  await task.finish({ keep: [] });
} catch (e) {
  // The user may have taken over the page or have to sign in there, so it is left as it is.
  await say('failed', String(e?.message ?? e).split('\n')[0].slice(0, 300));
}
