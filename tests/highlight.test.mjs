import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { langOf, lines, tokens } from '../ui/highlight.js';

const kinds = (text, lang) => tokens(text, lang).filter(([k]) => k).map(([k, t]) => `${k}:${t}`);

test('languages are known by file name or label', () => {
  assert.deepEqual(['a/b.TS', 'x\\main.rs', 'python', 'Dockerfile', 'a.txt', '', null].map(langOf), ['js', 'rust', 'python', 'sh', null, null, null]);
});

test('the usual parts get a color', () => {
  assert.deepEqual(kinds("const a = f('x // y', 0x1F); // akhir", 'js'), ['key:const', 'fn:f', "str:'x // y'", 'num:0x1F', 'com:// akhir']);
  assert.deepEqual(kinds('let x = a / b / c; y = /a[/]b/g', 'js'), ['key:let', 'str:/a[/]b/g']);
  assert.deepEqual(kinds("fn a<'x>(s: &'x str) -> String { println!(\"{s}\") }", 'rust'), ['key:fn', 'type:String', 'fn:println!', 'str:"{s}"']);
  assert.deepEqual(kinds('def f():\n  """a\n  b"""\n  return None # x', 'python'), ['key:def', 'fn:f', 'str:"""a\n  b"""', 'key:return', 'key:None', 'com:# x']);
  assert.deepEqual(kinds('{"a": "b", "c": [1, true]}', 'json'), ['prop:"a"', 'str:"b"', 'prop:"c"', 'num:1', 'key:true']);
  assert.deepEqual(kinds('SELECT nama FROM toko -- semua', 'sql'), ['key:SELECT', 'key:FROM', 'com:-- semua']);
  assert.deepEqual(kinds('a:\n  b: "x" # y', 'conf'), ['prop:a', 'prop:  b', 'str:"x"', 'com:# y']);
  assert.deepEqual(kinds('.a { color: #fff; width: 10px }', 'css'), ['type:.a', 'prop:color', 'num:#fff', 'prop:width', 'num:10px']);
  assert.deepEqual(kinds('<a href="x">t</a>', 'html'), ['key:<a', 'prop:href', 'str:"x"', 'key:>', 'key:</a>']);
  assert.deepEqual(lines('/* a\nb */ c', 'js'), [[['com', '/* a']], [['com', 'b */'], ['', ' c']]]);
});

test('nothing is ever lost or changed, and real files stay fast', () => {
  const start = Date.now();
  for (const dir of ['ui', 'src-tauri/src', 'tests', '.']) for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    const lang = langOf(name);
    if (!lang || name.startsWith('.')) continue;
    const text = readFileSync(new URL(`../${dir}/${name}`, import.meta.url), 'utf8');
    assert.equal(tokens(text, lang).map(([, t]) => t).join(''), text, name);
    assert.equal(lines(text, lang).length, text.split('\n').length, name);
  }
  for (const lang of ['js', 'rust', 'python', 'lua', 'sh', 'css', 'html', 'json', 'conf', 'sql', 'php', 'ruby', 'c', 'go']) for (const odd of ['"', "'''", '`${', '/*', '--[[', '<!--', '"'.repeat(5000), '/'.repeat(5000), '<'.repeat(5000), ' '.repeat(5000), '\\'.repeat(5000)]) assert.equal(tokens(odd, lang).map(([, t]) => t).join(''), odd);
  assert.ok(Date.now() - start < 5000, `${Date.now() - start} ms`);
});
