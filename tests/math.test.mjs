import test from 'node:test';
import assert from 'node:assert/strict';
const { looksLikeMath } = await import('../ui/math.js'), { inline, parse } = await import('../ui/render.js');

const kinds = (text) => inline(text).map((x) => `${x.kind}:${x.text}`);
test('formulas are told from prices and variables', () => {
  for (const x of ['x', 'x^2', '\\frac{a}{b}', 'a_1', 'a + b = c', 'e^{-x}', 'n > 0', 'O(n^2)']) assert.ok(looksLikeMath(x), x);
  for (const x of ['5 and ', 'HOME/', 'PATH:', 'MY_VAR:', 'env', '10', ' x', 'user_name', 'a-b/file']) assert.ok(!looksLikeMath(x), x);
  for (const plain of ['It costs $5 and $10.', 'echo $HOME/$PATH', 'cp $SRC $DST', 'set $MY_VAR:$OTHER', '$1 or $2', 'US$5 = $6', '`$x$` stays']) assert.ok(!kinds(plain).some((x) => x.startsWith('math')), plain);
  assert.deepEqual(kinds('so $x^2$ and \\(y\\), $5'), ['text:so ', 'math:x^2', 'text: and ', 'math:y', 'text:, $5']);
});
test('formulas on lines of their own', () => {
  assert.deepEqual(parse('a\n$$\n\\frac{1}{2}\n$$\nb'), [{ type: 'p', text: 'a' }, { type: 'math', text: '\\frac{1}{2}' }, { type: 'p', text: 'b' }]);
  assert.deepEqual(parse('\\[ x = 1 \\]')[0], { type: 'math', text: 'x = 1' });
  assert.deepEqual(parse('```math\nx^2\n```')[0], { type: 'math', text: 'x^2' });
  assert.equal(parse('```sh\necho $$\n```')[0].type, 'code');
  assert.equal(parse('$$\nnot finished')[0].type, 'p');
});
