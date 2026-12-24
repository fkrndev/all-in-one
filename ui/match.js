// Pure functions for command suggestions and file mentions.

/** The app's built-in tools that need no permission, by the title of Devin's step. `free`: tool names per server. Any other title, or a command, is still asked about. */
export function isOwnTool(title, kind, free) {
  const [, tool, server] = /^Calling (\w+) from ([\w-]+)$/.exec(title ?? '') ?? [];
  return Boolean(tool) && Object.hasOwn(free, server) && free[server].includes(tool) && !['execute', 'edit', 'delete', 'move'].includes(kind);
}

/** Which suggestion fits the cursor position, or null. */
export function trigger(text, caret) {
  const before = text.slice(0, caret);
  let m = before.match(/^\/([\w:-]*)$/);
  if (m) return { kind: 'command', query: m[1], from: 0, to: caret };
  m = before.match(/(?:^|\s)@(?:"([^"\n]*)|([^\s"]*))$/);
  if (!m) return null;
  return { kind: 'file', query: m[1] ?? m[2], from: before.lastIndexOf('@'), to: caret };
}

function score(text, query) {
  const t = text.toLowerCase(), base = t.slice(t.lastIndexOf('/') + 1);
  if (base === query) return 0;
  if (base.startsWith(query)) return 1;
  if (base.includes(query)) return 2;
  if (t.includes(query)) return 3;
  let i = 0;
  for (const c of t) if (c === query[i]) i++;
  return i === query.length ? 4 : -1;
}

/** The best match first; when equal, the shorter one. */
export function rank(items, query, key = (x) => x, limit = 12) {
  const q = query.toLowerCase().replaceAll('\\', '/');
  if (!q) return items.slice(0, limit);
  return items.map((item) => ({ item, s: score(key(item), q), n: key(item).length }))
    .filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || a.n - b.n).slice(0, limit).map((x) => x.item);
}

export const mention = (path) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/** Files mentioned in a text, only those that exist in the project. */
export function mentions(text, files) {
  const known = new Set(files), found = new Set();
  for (const m of text.matchAll(/(?:^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const path = m[1] ?? m[2], bare = path.replace(/[.,;:!?)\]]+$/, '');
    if (known.has(path)) found.add(path);
    else if (known.has(bare)) found.add(bare);
  }
  return [...found];
}

export const fileUri = (path) => 'file:///' + path.replaceAll('\\', '/').replace(/^\/+/, '').split('/')
  .map((part, i) => (i === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part))).join('/');
