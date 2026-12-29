// Mind maps as text and as slides, without the page around them.

const fresh = () => crypto.randomUUID().slice(0, 13);
/** A branch from its words. */
export const branch = (topic, children = []) => ({ id: fresh(), topic, children });

/** A map from an indented list. One line alone at the top is the middle; otherwise the title is. */
export function fromOutline(text, title) {
  const rows = String(text ?? '').split('\n').filter((x) => x.trim()).map((line) => {
    const head = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    const [, space, words] = /^(\s*)(?:[-*+•]\s+|\d+[.)]\s+)?(.*)$/.exec(line);
    return { deep: head ? (head[1].length - 1) * 2 : space.replaceAll('\t', '  ').length, head: Boolean(head), topic: (head ? head[2] : words).replace(/\*\*|__|`/g, '').trim() };
  }).filter((x) => x.topic);
  const top = { deep: -1, node: branch(title) }, stack = [top];
  let under = -2;
  for (const row of rows) {
    // A list below a heading belongs to it, although it is not indented.
    if (row.head) under = row.deep;
    const deep = row.head ? row.deep : row.deep + (under + 2);
    while (stack.length > 1 && stack.at(-1).deep >= deep) stack.pop();
    const node = branch(row.topic);
    stack.at(-1).node.children.push(node);
    stack.push({ deep, node });
  }
  const [only, ...rest] = top.node.children;
  return only && !rest.length && only.children.length ? only : top.node;
}
export const toOutline = (node, deep = 0) => [`${'  '.repeat(deep)}- ${node.topic}`, ...(node.children ?? []).map((x) => toOutline(x, deep + 1))].join('\n');

/** What a presentation shows: one screen for the middle, and one for each branch that has something below it. */
export function slides(root) {
  const out = [];
  (function walk(node, way, color) {
    const parts = (node.children ?? []).map((x, i) => ({ id: x.id, topic: x.topic, below: (x.children ?? []).map((y) => y.topic), color: way.length ? color : i }));
    // What stands on one screen in small letters needs a screen of its own only when there is more to it.
    if (parts.length || !way.length) out.push({ id: node.id, topic: node.topic, way: way.map((x) => x.topic), color, parts });
    (node.children ?? []).forEach((x, i) => { if (!way.length ? x.children?.length : x.children?.some((y) => y.children?.length)) walk(x, [...way, node], way.length ? color : i); });
  })(root, [], 0);
  return out;
}
