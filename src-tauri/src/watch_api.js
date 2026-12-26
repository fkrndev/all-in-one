// Runs inside ego lite: opens a page of the site, so that its sign-in counts, and asks one address of the same site for JSON again and again.
// Whatever the page sends to sign its own requests stays in the page: only the chosen fields and status numbers come out.
const about = ABOUT;
const { appendFile, access } = await import('node:fs/promises');
const say = (kind, text = '') => appendFile(about.log, `${JSON.stringify({ kind, text })}\n`);
const alive = () => { try { process.kill(about.app, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const stopped = async () => !alive() || access(about.stop).then(() => true, () => false);
const second = () => new Promise((done) => setTimeout(done, 1000));
const started = Date.now(), wanted = about.until ? new RegExp(about.until, 'i') : null;
const place = `_${Math.random().toString(36).slice(2)}`;

const task = await createTaskSpace(about.name), page = task.page('p1');
/** Remembers, in the page only, how the page signs its requests to its own site. */
const hook = `(() => {
  let auth = null;
  Object.defineProperty(window, ${JSON.stringify(place)}, { value: () => auth });
  const own = (url) => { try { return new URL(url, location.href).origin === location.origin; } catch { return false; } };
  const plain = window.fetch;
  window.fetch = function (input, init) {
    try { const url = typeof input === 'object' && 'url' in input ? input.url : String(input), found = new Headers(init?.headers ?? input?.headers).get('authorization'); if (found && own(url)) auth = found; } catch {}
    return plain.apply(this, arguments);
  };
  const X = window.XMLHttpRequest?.prototype;
  if (!X) return;
  const open = X.open, set = X.setRequestHeader, to = new WeakMap();
  X.open = function (method, url) { to.set(this, url); return open.apply(this, arguments); };
  X.setRequestHeader = function (name, value) { if (/^authorization$/i.test(name) && own(to.get(this))) auth = value; return set.apply(this, arguments); };
})()`;
const ask = () => page.evaluate(async ({ url, origin, fields, place }) => {
  if (location.origin !== origin) return { away: location.origin };
  const auth = window[place]?.();
  let r;
  try { r = await fetch(url, { headers: auth ? { authorization: auth } : {}, credentials: 'include', cache: 'no-store', redirect: 'error' }); } catch { return { why: 'The address did not answer, or leads somewhere else.' }; }
  if (!r.ok) return { status: r.status };
  let all;
  try { all = await r.json(); } catch { return { why: 'The answer is not JSON.' }; }
  const got = {}, missing = [];
  for (const path of fields) {
    const value = path.split(/[.[\]]+/).filter(Boolean).reduce((at, key) => (at !== null && typeof at === 'object' && Object.hasOwn(at, key) ? at[key] : undefined), all);
    if (value === undefined) missing.push(path);
    got[path] = value === undefined ? null : typeof value === 'object' ? JSON.stringify(value).slice(0, 500) : typeof value === 'string' ? value.slice(0, 500) : value;
  }
  return { got, missing };
}, { url: about.url, origin: about.origin, fields: about.fields, place });
const why = (x) => (x.away ? `The page leads to ${x.away}.` : x.why ?? `The address answered with status ${x.status}${[401, 403].includes(x.status) ? ': the user has to sign in to this site in ego lite, or may not see this' : ''}.`);
const fits = (got) => wanted.test(Object.values(got).map(String).join('\n'));

async function watch() {
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: hook });
  await page.goto(about.page);
  let x;
  // The page needs a moment before it has signed its first request.
  for (let i = 0; i < 25; i++) { if (await stopped()) return; x = await ask(); if (x.got || x.away) break; await second(); }
  if (!x.got) return say('failed', why(x));
  if (x.missing.length === about.fields.length) return say('failed', `The answer has none of these fields: ${x.missing.join(', ')}.`);
  let last = JSON.stringify(x.got);
  if (wanted && fits(x.got)) return say('changed', last);
  if (!wanted && about.since !== null && last !== about.since) { if (!about.repeat) return say('changed', last); await say('started', about.since); await say('news', last); } else await say('started', last);
  for (let wrong = 0; ;) {
    for (let i = 0; i < about.every; i++) { if (await stopped()) return; await second(); }
    if (Date.now() - started > about.most * 1000) return say('failed', 'It was watched for three days.');
    x = await ask().catch((e) => ({ why: String(e?.message ?? e).split('\n')[0].slice(0, 200) }));
    if (!x.got) {
      if (++wrong === 4) return say('failed', why(x));
      // The sign-in of a page left open runs out; loading it again renews it.
      await page.goto(about.page).catch(() => {});
      for (let i = 0; i < 8; i++) await second();
      continue;
    }
    wrong = 0;
    const now = JSON.stringify(x.got);
    if (now === last) continue;
    last = now;
    if (wanted ? fits(x.got) : !about.repeat) return say('changed', now);
    if (about.repeat) await say('news', now);
  }
}
try { await watch(); } catch (e) { await say('failed', String(e?.message ?? e).split('\n')[0].slice(0, 300)); }
await task.finish({ keep: [] }).catch(() => {});
