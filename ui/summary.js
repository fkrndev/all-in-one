// Pure functions: sum up tool steps in one line, such as "Created a.md, ran a command".
import { diffLines } from './render.js';

const name = (path) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const pathOf = (t) => t.content?.find((c) => c.type === 'diff')?.path ?? t.locations?.[0]?.path;

const KINDS = {
  created: { file: 'files', doing: 'Writing' },
  edited: { file: 'files', doing: 'Editing' },
  read: { file: 'files', doing: 'Reading' },
  deleted: { file: 'files', doing: 'Deleting' },
  ran: { one: 'a command', many: 'commands', doing: 'Running' },
  searched: { one: 'the code', many: 'times', doing: 'Searching' },
  fetched: { one: 'a page', many: 'pages', doing: 'Fetching' },
  used: { one: 'a tool', many: 'tools', doing: 'Using' },
};

export function category(t) {
  if (t.kind === 'edit') return t.content?.some((c) => c.type === 'diff' && c.oldText == null && c.newText) ? 'created' : 'edited';
  if (t.kind === 'execute' || typeof t.rawInput?.command === 'string') return 'ran';
  return { read: 'read', delete: 'deleted', search: 'searched', fetch: 'fetched' }[t.kind] ?? 'used';
}

export function counts(tools) {
  let added = 0, removed = 0;
  for (const t of tools) for (const c of t.content ?? []) {
    if (c.type !== 'diff') continue;
    for (const l of diffLines(c.oldText, c.newText, 0)) { if (l.kind === 'add') added++; else if (l.kind === 'del') removed++; }
  }
  return { added, removed };
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function summarize(tools) {
  const groups = new Map();
  for (const t of tools) { const c = category(t); groups.set(c, [...(groups.get(c) ?? []), t]); }
  return capital([...groups].map(([c, list]) => {
    const k = KINDS[c];
    if (k.file) {
      const files = new Set(list.map(pathOf).filter(Boolean));
      // Two changed files still fit by name; for files only read, the number is enough.
      if (files.size === 2 && c !== 'read') return `${c} ${[...files].map(name).join(' and ')}`;
      return files.size === 1 ? `${c} ${name([...files][0])}` : files.size ? `${c} ${files.size} files` : `${c} a file`;
    }
    if (c === 'used' && list.length === 1 && list[0].title) return list[0].title;
    if (c === 'ran' && tools.length === 1 && list[0].rawInput?.description) return list[0].rawInput.description;
    return list.length === 1 ? `${c} ${k.one}` : `${c} ${list.length} ${k.many}`;
  }).join(', '));
}

/** One step with its details: { text, detail }. */
export function step(t) {
  const c = category(t), path = pathOf(t);
  if (c === 'ran' && t.rawInput?.command && t.rawInput.description) return { text: t.rawInput.description, detail: '' };
  if (c === 'ran' && t.rawInput?.command) return { text: 'Ran', detail: t.rawInput.command };
  if (KINDS[c].file && path) return { text: capital(c), detail: name(path) };
  return { text: t.title ?? capital(`${c} ${KINDS[c].one ?? 'a file'}`), detail: '' };
}

/** What is going on right now, for example "Writing a.c". */
export function activity(t) {
  const c = category(t), path = pathOf(t);
  const what = c === 'ran' ? t.rawInput?.command?.trim().split('\n')[0] : KINDS[c].file ? path && name(path) : c === 'searched' ? 'the code' : t.title;
  return `${KINDS[c].doing} ${what ?? ''}`.trim();
}

export function elapsed(ms) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

/** The list from `devin mcp list`: { name, enabled, detail }. */
export function parseConnectors(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(/^ {2}(\S) (.+?)(\s+\(([^)]*)\))?$/);
    if (head) out.push({ name: head[2], enabled: head[4] !== 'disabled', detail: '' });
    else if (out.length && /^ {4}(Command|URL):/i.test(line)) out.at(-1).detail = line.trim().replace(/^\w+:\s*/, '');
  }
  return out;
}

/** The list from `devin skills list`: { name, detail }. */
export const parseSkills = (text) => [...text.matchAll(/^ {2}\/(\S+)\s{2,}(?:.*?\S)\s{2,}(.*)$/gm)].map((m) => ({ name: m[1], detail: m[2] }));

/** Prices from `devin models list`: id → { free, price }, per 1 million tokens. */
export function parseModels(text) {
  const out = new Map();
  for (const m of text.matchAll(/^ {2}(\S+)\s{2,}.*\[([^\]]*)\]\s*$/gm)) {
    const cost = (what) => m[2].match(new RegExp(`(\\$[\\d.]+) / 1M ${what}`))?.[1];
    const free = /(^|, )Free$/.test(m[2]);
    if (free || cost('Input')) out.set(m[1], { free, price: free ? 'Free' : `${cost('Input')} in · ${cost('Output')} out` });
  }
  return out;
}

export function parseAccount(text) {
  const field = (key) => text.match(new RegExp(`^\\s*${key}:\\s+(.+)$`, 'm'))?.[1].trim() ?? '';
  return { name: field('Name'), email: field('Email'), plan: field('Tier').replace(/^Devin\s+/, '') };
}
