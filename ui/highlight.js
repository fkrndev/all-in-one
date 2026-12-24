// A small code colorer. Not a parser: recognizing comments, strings, numbers, keywords and function names is enough.
// The result is pieces of [kind, text] that, joined together, always equal the input exactly.

const words = (text) => new Set(text.split(' '));
const C = 'if else for while do switch case default break continue return try catch finally throw new delete class extends static public private protected const void this super null true false import package enum interface in is as';
const LANGS = {
  js: { keys: words(`${C} let var function async await of typeof instanceof yield export from undefined type implements readonly declare namespace keyof infer satisfies abstract get set`), line: '//', block: true, back: true, slash: true },
  rust: { keys: words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while None Some Ok Err'), line: '//', block: true, char: true },
  go: { keys: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota'), line: '//', block: true, back: true },
  c: { keys: words(`${C} auto bool char double float int long short signed unsigned struct union typedef sizeof extern goto inline namespace using template typename virtual override operator nullptr string var foreach readonly sealed partial async await internal out ref get set val fun when object data sealed lateinit final abstract synchronized throws implements instanceof boolean byte func let guard protocol extension self nil`), line: '//', block: true, pre: true },
  php: { keys: words(`${C} function echo print foreach elseif endif endforeach use namespace trait abstract final fn match self parent array global isset unset require require_once include include_once and or not`), line: '//', hash: true, block: true, dollar: true },
  python: { keys: words('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case self'), line: '#', triple: true, at: true },
  ruby: { keys: words('alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_accessor attr_reader puts'), line: '#', at: true },
  lua: { keys: words('and break do else elseif end false for function goto if in local nil not or repeat return then true until while continue self'), line: '--', luaBlock: true },
  sh: { keys: words('if then else elif fi for while until do done case esac function in return exit export local readonly set unset source echo cd param begin process foreach try catch finally throw switch'), line: '#', dollar: true, psBlock: true },
  sql: { keys: words('select from where insert into values update set delete create table alter drop index view join left right inner outer full on group by order having limit offset union all distinct as and or not null is in like between case when then else end primary key foreign references default unique check begin commit rollback returning with exists asc desc integer text varchar boolean timestamp'), line: '--', block: true, any: true },
  css: { css: true }, html: { html: true }, json: { json: true, keys: words('true false null') }, conf: { conf: true, keys: words('true false null yes no on off') },
};
const EXT = { js: 'js mjs cjs jsx ts tsx mts cts javascript typescript svelte vue', rust: 'rs rust', go: 'go golang', c: 'c h cc cpp cxx hpp cs java kt kts swift scala dart csharp c++ kotlin glsl hlsl', php: 'php', python: 'py pyw python', ruby: 'rb ruby', lua: 'lua luau', sh: 'sh bash zsh shell ps1 psm1 powershell bat cmd dockerfile makefile', sql: 'sql', css: 'css scss less', html: 'html htm xml svg xhtml', json: 'json jsonc json5', conf: 'yml yaml toml ini cfg conf env properties' };
const BY = new Map(Object.entries(EXT).flatMap(([lang, list]) => list.split(' ').map((x) => [x, lang])));
/** Above this size, speed matters more than color. */
export const MAX = 200_000;

/** The language from a file name or the label of a code block, or `null`. */
export function langOf(name) {
  const base = String(name ?? '').split(/[\\/]/).pop().toLowerCase();
  return BY.get(base.includes('.') ? base.split('.').pop() : base) ?? null;
}

const STR = `"(?:\\\\[^]|[^"\\\\\\n])*"?|'(?:\\\\[^]|[^'\\\\\\n])*'?`, NUM = '\\b(?:0[xXbBoO][\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][+-]?\\d+)?)\\w*';
const made = new Map();
function rule(lang) {
  if (made.has(lang)) return made.get(lang);
  const o = LANGS[lang], comment = [], text = [];
  if (o.html) made.set(lang, /(?<com><!--[^]*?(?:-->|$))|(?<key><\/?[A-Za-z][\w:.-]*|\/?>|<[!?][^>]*>)|(?<prop>[\w:@.-]+(?==))|(?<str>(?<==\s*)(?:"[^"]*"?|'[^']*'?))/g);
  else if (o.css) made.set(lang, /(?<com>\/\*[^]*?(?:\*\/|$))|(?<str>"[^"\n]*"?|'[^'\n]*'?)|(?<key>@[\w-]+|!important)|(?<prop>--[\w-]+|(?<=[{;]\s*)[\w-]+(?=\s*:))|(?<num>#[\da-fA-F]{3,8}\b|-?\b\d*\.?\d+(?:%|[a-z]+)?\b)|(?<fn>[\w-]+(?=\())|(?<type>[.#][A-Za-z_][\w-]*)/g);
  else if (o.json) made.set(lang, /(?<com>\/\/.*|\/\*[^]*?(?:\*\/|$))|(?<prop>"(?:\\[^]|[^"\\\n])*"(?=\s*:))|(?<str>"(?:\\[^]|[^"\\\n])*"?)|(?<num>-?\b\d[\d.eE+-]*)|(?<word>[A-Za-z]+)/g);
  else if (o.conf) made.set(lang, /(?<com>(?<=^|\s)[#;].*)|(?<key>^\s*\[[^\]\n]*\])|(?<prop>^[ \t-]*[\w."'/-]+(?=\s*[:=]))|(?<str>"(?:\\[^]|[^"\\\n])*"?|'[^'\n]*'?)|(?<num>\b\d[\w.:-]*)|(?<word>[A-Za-z]+)/gm);
  else {
    if (o.luaBlock) comment.push('--\\[(=*)\\[[^]*?(?:\\]\\1\\]|(?![^]))');
    if (o.psBlock) comment.push('<#[^]*?(?:#>|(?![^]))');
    if (o.block) comment.push('/\\*[^]*?(?:\\*/|(?![^]))');
    if (o.line) comment.push(o.line === '#' ? '(?<![\\w$&{])#.*' : `${o.line}.*`);
    if (o.hash) comment.push('#(?!\\[).*');
    if (o.triple) text.push(`"""[^]*?(?:"""|(?![^]))|'''[^]*?(?:'''|(?![^]))`);
    if (o.back) text.push('`(?:\\\\[^]|[^`\\\\])*`?');
    // A regex after a character that cannot be followed by a division.
    if (o.slash) text.push('(?<=(?:^|[=(,:;!&|?{}\\[>]|return)\\s*)/(?![/*\\s])(?:\\\\.|\\[(?:\\\\.|[^\\]\\\\\\n])*\\]|[^/\\\\\\n])+/[a-z]*');
    // In Rust the single quote is also used for lifetimes.
    text.push(o.char ? `b?r?#*"(?:\\\\[^]|[^"\\\\])*"?#*|'(?:\\\\.[^']*|[^'\\\\\\n])'` : STR);
    const extra = [o.dollar ? '(?<prop>\\$\\{?[\\w:?!@#*]+\\}?)|' : '', o.at ? '(?<type>@[\\w.]+)|' : '', o.pre ? '(?<type>^\\s*#\\w+)|' : ''].join('');
    made.set(lang, new RegExp(`(?<com>${comment.join('|')})|(?<str>${text.join('|')})|${extra}(?<num>${NUM})|(?<word>[A-Za-z_][\\w]*!?)`, 'gm'));
  }
  return made.get(lang);
}

export function tokens(text, lang) {
  if (!LANGS[lang]) return [['', text]];
  const { keys, any } = LANGS[lang], out = [], re = new RegExp(rule(lang)), push = (kind, part) => { if (part) { const last = out.at(-1); if (last && last[0] === kind) last[1] += part; else out.push([kind, part]); } };
  let at = 0;
  for (const m of text.matchAll(re)) {
    push('', text.slice(at, m.index));
    at = m.index + m[0].length;
    let kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    if (kind === 'word') {
      const word = m[0].replace(/!$/, '');
      kind = keys?.has(any ? word.toLowerCase() : word) ? 'key' : m[0].endsWith('!') || /^\s*\(/.test(text.slice(at, at + 8)) ? 'fn' : /^[A-Z][A-Za-z\d]*[a-z]/.test(word) ? 'type' : '';
    }
    push(kind, m[0]);
  }
  push('', text.slice(at));
  return out;
}

/** Pieces per line, so that a long comment stays colored on all of its lines. */
export function lines(text, lang) {
  const out = [[]];
  for (const [kind, part] of tokens(text, lang)) part.split('\n').forEach((piece, i) => { if (i) out.push([]); if (piece) out.at(-1).push([kind, piece]); });
  return out;
}

const node = ([kind, part]) => { if (!kind) return part; const n = document.createElement('span'); n.className = `t-${kind}`; n.textContent = part; return n; };
/** DOM nodes for one list of pieces; the content is always text, never HTML. */
export const paint = (list) => list.map(node);
