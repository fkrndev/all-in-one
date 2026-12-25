import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOOKS } from '../ui/themes.js';

const css = readFileSync(new URL('../ui/themes.css', import.meta.url), 'utf8');
const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('every color theme is complete and readable, light and dark', () => {
  const blocks = Object.fromEntries([...css.matchAll(/\[data-look="(\w+)"\] \{([^}]*)\}/g)].map(([, id, body]) => [id, body]));
  assert.deepEqual(Object.keys(blocks).sort(), LOOKS.map((x) => x.id).filter((id) => id !== 'blue').sort());
  assert.equal(LOOKS.length, 11);
  for (const [id, body] of Object.entries(blocks)) {
    const colors = Object.fromEntries([...body.matchAll(/--(\w+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(([, name, a, b]) => [name, [a, b]]));
    for (const mode of [0, 1]) {
      const at = (name) => colors[name][mode], needs = (front, back, least) => assert.ok(contrast(at(front), at(back)) >= least, `${id} ${mode ? 'dark' : 'light'}: ${front} on ${back} is ${contrast(at(front), at(back)).toFixed(2)}`);
      for (const back of ['bg', 'side', 'raised', 'field', 'hover', 'active', 'bubble']) needs('text', back, 7);
      for (const back of ['bg', 'side', 'raised', 'field']) { needs('dim', back, 4.5); needs('blue', back, 4.5); }
      needs('faint', 'bg', 4.5);
    }
    for (const stop of body.match(/--accent: [^;]*/)[0].match(/#\w{6}/g)) assert.ok(contrast(stop, '#ffffff') >= 4.5, `${id}: white on ${stop}`);
  }
});
