// Single messages: their right-click menu, and chapters, which are messages the user pinned to jump back to.
import { el } from './render.js';
import { clipboard, askText } from './ui.js';
import { light } from './search.js';

/** A short title from the first line of a message, without its Markdown marks. */
export function titleOf(text) {
  const line = text.split('\n').map((l) => l.replace(/^[\s>#*+-]+|^\s*\d+[.)] /, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').trim()).find((l) => l && !/^[|~]/.test(l)) ?? 'Message';
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

const LONGEST = 20_000;
/** A message as a Markdown quote, with a line that says whose it is. */
export function quoted(from, text) {
  const part = text.trim(), whole = part.length > LONGEST ? `${part.slice(0, LONGEST)}…` : part;
  return `About ${from ? `this message from ${from}` : 'my earlier message'}:\n\n${whole.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}`;
}

/** Chapters per conversation: { n, k, title }. `n` is the number of the user's message, `k` which answer below it, or -1 for the message itself. */
export function chapterStore(store) {
  const all = () => store.get('chapters', {});
  const put = (key, list) => { const { [key]: _, ...rest } = all(); store.set('chapters', list.length ? { ...rest, [key]: list } : rest); };
  const of = (key) => all()[key] ?? [], is = (a) => (b) => a.n === b.n && a.k === b.k;
  return {
    of, has: (key, spot) => of(key).some(is(spot)),
    add: (key, chapter) => put(key, [...of(key).filter((c) => !is(chapter)(c)), chapter].sort((a, b) => a.n - b.n || a.k - b.k)),
    remove: (key, spot) => put(key, of(key).filter((c) => !is(spot)(c))),
    /** After a revert, what was pinned further down no longer exists. */
    keep(key, count) { const list = of(key), left = list.filter((c) => c.n <= count); if (left.length < list.length) put(key, left); },
    move(from, to) { const list = of(from); if (from === to || !list.length) return; put(to, list); put(from, []); },
    drop(key) { if (of(key).length) put(key, []); },
  };
}

/** Where a message is in its conversation. `hidden` user messages come before what is drawn. */
export function spotOf(log, node, hidden) {
  let n = hidden, k = -1;
  for (const x of log.children) {
    if (x.matches('.message')) { n++; k = -1; } else if (x.matches('.agent')) k++; else continue;
    if (x === node) return { n, k };
  }
  return null;
}
export function nodeAt(log, { n, k }, hidden) {
  let at = hidden, seen = -1, last = null;
  for (const x of log.children) {
    if (x.matches('.message')) { if (at === n) break; at++; seen = -1; } else if (x.matches('.agent')) seen++; else continue;
    if (at !== n) continue;
    last = x;
    if (seen === k) return x;
  }
  return last;
}

/** The text as it looks on screen, without the buttons of code blocks. */
function looks(node) {
  const copy = node.cloneNode(true), doc = node.ownerDocument;
  for (const x of copy.querySelectorAll('.copy, .run-code')) x.remove();
  const box = el('div', { className: 'unseen' }, copy);
  doc.body.append(box);
  const text = copy.innerText.trim();
  box.remove();
  return text;
}

/**
 * `sessionAt(node)` finds the session a message belongs to, `textOf(s, node)` its Markdown, `reach(s, n)` draws older turns until message `n` is there.
 */
export function messages({ store, keyOf, sessionAt, textOf, stepOf, nameOf, attach, fork, reach, guard, changed }) {
  const chapters = chapterStore(store);
  /** Titles above the messages that are pinned. */
  function mark(s) {
    for (const x of s.log.querySelectorAll('[data-chapter]')) delete x.dataset.chapter;
    for (const c of chapters.of(keyOf(s))) if (c.n > (s.hidden ?? 0)) { const node = nodeAt(s.log, c, s.hidden ?? 0); if (node) node.dataset.chapter = c.title; }
  }
  const whose = (s, node) => (node.matches('.message') ? null : nameOf(s));
  const pinned = (s, node) => Boolean(node.dataset.chapter);
  function pin(s, node, title = titleOf(textOf(s, node))) {
    const spot = spotOf(s.log, node, s.hidden ?? 0);
    if (!spot) return;
    if (pinned(s, node) && title === node.dataset.chapter) chapters.remove(keyOf(s), spot); else chapters.add(keyOf(s), { ...spot, title });
    mark(s);
    changed();
  }
  const unpin = (s, node) => pin(s, node, node.dataset.chapter);

  /** The menu for the message below the pointer, or nothing. */
  function items(target) {
    const node = target.closest?.('.agent, .message'), s = node && sessionAt(node);
    if (!s || node.parentNode !== s.log) return null;
    const text = () => textOf(s, node), step = stepOf(s, node), body = node.matches('.message') ? node.querySelector('.text') : node;
    return [
      { label: 'Copy message', icon: 'copy', run: () => guard(() => clipboard().writeText(looks(body))) },
      { label: 'Copy message as Markdown', icon: 'code', run: () => guard(() => clipboard().writeText(text())) }, '-',
      { label: 'Attach message as context', icon: 'plus', run: () => attach({ name: node.matches('.message') ? 'Your message' : `Message from ${nameOf(s)}`, quote: quoted(whose(s, node), text()) }) },
      ...(pinned(s, node) ? [
        { label: 'Rename chapter…', icon: 'edit', run: async () => { const title = await askText('Rename chapter', node.dataset.chapter); if (title && title !== node.dataset.chapter) pin(s, node, title); } },
        { label: 'Unpin chapter', icon: 'pin', run: () => unpin(s, node) }] : [{ label: 'Pin as chapter', icon: 'pin', run: () => pin(s, node) }]),
      ...(step ? ['-', { label: 'Fork from here', icon: 'fork', detail: 'Starts a new session, keeps this one', run: () => fork(s, step) }] : [])];
  }

  async function jump(s, chapter) {
    await reach(s, chapter.n);
    const node = nodeAt(s.log, chapter, s.hidden ?? 0);
    if (!node) throw 'That message is no longer in this conversation.';
    node.scrollIntoView({ block: 'start' });
    node.classList.remove('spotted');
    requestAnimationFrame(() => node.classList.add('spotted'));
    setTimeout(() => node.classList.remove('spotted'), 1800);
  }
  /** Goes to the message in turn `n` that holds the text that was searched for. */
  async function show(s, n, { user, exact }, words) {
    await reach(s, n);
    const flat = (x) => x.replace(/\s+/g, ' ').trim(), all = [...s.log.children].filter((x) => x.matches(user ? '.message' : '.agent') && spotOf(s.log, x, s.hidden ?? 0)?.n === n);
    const node = all.findLast((x) => flat(textOf(s, x)).includes(flat(exact))) ?? all.at(-1);
    if (!node) return false;
    // A long message of the user is folded.
    if (node.querySelector('.user.cut:not(.full)')) node.querySelector('.user > .link').click();
    light(node, words);
    return true;
  }
  /** Everything pinned in this conversation, to jump to. */
  const list = (s) => chapters.of(keyOf(s)).map((c) => ({ label: c.title, icon: c.k < 0 ? 'chat' : 'note', run: () => guard(() => jump(s, c)) }));
  return {
    items, mark, list, show, pinned, toggle: (s, node) => (pinned(s, node) ? unpin(s, node) : pin(s, node)),
    keep: (s, count) => chapters.keep(keyOf(s), count), move: chapters.move, drop: chapters.drop,
  };
}
