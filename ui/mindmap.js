// Mind maps: drawn and changed with Mind Elixir, kept on this computer, shown large in a presentation, and made by agents.
import MindElixir from './vendor/mind-elixir.mjs';
import { el } from './render.js';
import { icon } from './icons.js';
import { askText, confirmAction, menu } from './ui.js';
import { branch, fromOutline, slides, toOutline } from './outline.js';

export const COLORS = ['#4b8df8', '#22b573', '#f2994a', '#a66cf5', '#eb5f8d', '#14b3c4', '#d9a511', '#e5604d'];
const LAYOUTS = [[2, 'Both sides'], [1, 'To the right'], [3, 'Downwards']];
const EN = { addChild: 'Add child (Tab)', addParent: 'Add parent', addSibling: 'Add sibling (Enter)', removeNode: 'Delete', focus: 'Show only this branch', cancelFocus: 'Show everything', moveUp: 'Move up', moveDown: 'Move down', link: 'Connect to…', linkBidirectional: 'Connect both ways to…', clickTips: 'Click the other one', summary: 'Bracket with a note' };
const VARS = { '--main-color': 'var(--text)', '--main-bgcolor': 'var(--raised)', '--main-bgcolor-transparent': 'transparent', '--color': 'var(--text)', '--bgcolor': 'transparent', '--selected': '#4b8df8', '--accent-color': '#e5604d', '--root-color': '#fff', '--root-bgcolor': '#2b5bd7', '--root-border-color': '#2b5bd7', '--root-radius': '18px', '--main-radius': '13px', '--topic-padding': '5px 10px', '--panel-color': 'var(--text)', '--panel-bgcolor': 'var(--raised)', '--panel-border-color': 'var(--line)', '--map-padding': '60px 90px', '--node-gap-x': '26px', '--node-gap-y': '8px', '--main-gap-x': '58px', '--main-gap-y': '16px' };
const EXAMPLE = () => { const x = branch('New mind map', [branch('First idea', [branch('Double-click to change it')]), branch('Second idea', [branch('Tab adds a child')]), branch('Third idea', [branch('Enter adds a sibling')])]); return x; };

/** `shown(node)` puts the page on the screen, `full(on)` makes the window fill the screen. */
export function mindmaps({ invoke, guard, shown, full, ask }) {
  const board = el('div', { className: 'mind-board' }), head = el('div', { className: 'mind-head' }), page = el('div', { className: 'page mindmap' }, head, board);
  let all = [], open = null, mind = null, saving = null;
  const latest = () => all.sort((a, b) => b.at - a.at);
  const find = (title) => all.find((x) => x.title.toLowerCase() === String(title ?? '').trim().toLowerCase());
  const load = async () => { all = await invoke('mindmaps'); latest(); };
  const write = (map) => invoke('mindmap_save', { id: map.id, map });

  /** Takes over what is drawn. The name of the map is what stands in its middle. */
  function take() {
    if (!mind || !open) return;
    const data = mind.getData();
    Object.assign(open, { title: data.nodeData.topic, at: Date.now(), layout: mind.direction, data: { nodeData: data.nodeData, arrows: data.arrows, summaries: data.summaries } });
  }
  function changed() { take(); clearTimeout(saving); saving = setTimeout(flush, 600); name.textContent = open?.title ?? ''; }
  async function flush() { clearTimeout(saving); if (!saving) return; saving = null; const map = open; if (map) await guard(() => write(map)); }

  const name = el('span');
  const button = (text, shape, run, title = '', className = '') => el('button', { type: 'button', className, title, onclick: run }, ...(shape ? [icon(shape)] : []), ...(text ? [text] : []));
  const small = (shape, title, run) => el('button', { type: 'button', className: 'tool-button', title, ariaLabel: title, onclick: run }, icon(shape));
  function drawHead() {
    const pick = el('button', { type: 'button', className: 'mind-pick', title: 'Your mind maps', onclick: () => { take(); menu(pick, latest().map((x) => ({ label: x.title || 'Untitled', checked: x === open, run: () => show(x) }))); } }, name, icon('down'));
    const more = small('more', 'More', () => menu(more, [
      { label: 'Layout', sub: () => LAYOUTS.map(([id, label]) => ({ label, checked: mind?.direction === id, run: () => { [, mind.initRight, mind.initSide, mind.initDown][id].call(mind); fit(); changed(); } })) },
      { label: 'Open all branches', run: () => { mind.expandNodeAll(mind.nodes.querySelector('.me-root .me-tpc'), true); fit(); changed(); } },
      { label: 'Copy as text', icon: 'copy', run: () => guard(() => navigator.clipboard.writeText(toOutline(mind.getData().nodeData))) }, { label: 'Save as picture…', icon: 'save', run: () => guard(picture) }, '-',
      { label: 'Delete this mind map', danger: true, run: () => guard(remove) }]));
    name.textContent = open?.title ?? '';
    head.replaceChildren(el('h2', { textContent: 'Mind map' }), ...(open ? [pick] : []), button('New', 'plus', () => guard(fresh)), ...(open ? [el('span', { className: 'space' }), small('minimize', 'Zoom out', () => mind.scale(mind.scaleVal / 1.2)), small('plus', 'Zoom in', () => mind.scale(mind.scaleVal * 1.2)), small('target', 'Show all of it', fit), more, button('Present', 'play', present, 'Full screen, one branch at a time (F5)', 'primary')] : []));
  }
  function fit() { requestAnimationFrame(() => { if (!mind || !board.clientHeight) return; mind.scaleFit(); if (mind.scaleVal > 1.3) { mind.scale(1.3); mind.toCenter(); } }); }
  function show(map) {
    if (open !== map) { flush(); open = map; }
    mind?.destroy?.();
    mind = null;
    if (!map) {
      board.replaceChildren(el('div', { className: 'mind-none' }, el('p', { textContent: 'Nothing here yet. Begin with an empty one, or let an agent make it from your project, a file or a text.' }), el('div', {}, button('New mind map', 'plus', () => guard(fresh), '', 'primary'), button('Ask an agent', 'bubble', () => ask('Make a mind map of ')))));
      return drawHead();
    }
    const room = el('div', { className: 'mind-room' });
    board.replaceChildren(room);
    mind = new MindElixir({ el: room, direction: map.layout ?? 2, toolBar: false, contextMenu: { focus: true, link: true, locale: EN }, newTopicName: 'New idea', alignment: 'nodes', scaleMin: 0.15, scaleMax: 3, theme: { name: 'app', palette: COLORS, cssVar: VARS } });
    map.data.nodeData.children?.forEach((x, i) => { x.branchColor ??= COLORS[i % COLORS.length]; });
    // Taken as a copy: the library adds links to parents, which cannot be saved.
    mind.init({ nodeData: structuredClone(map.data.nodeData), arrows: structuredClone(map.data.arrows ?? []), summaries: structuredClone(map.data.summaries ?? []), direction: map.layout ?? 2 });
    mind.bus.addListener('operation', () => changed());
    drawHead();
    fit();
  }
  async function make(nodeData) { const map = { id: crypto.randomUUID(), title: nodeData.topic, at: Date.now(), layout: 2, data: { nodeData } }; await write(map); all.push(map); return map; }
  async function fresh() { const title = await askText('What is it about?', ''); if (!title?.trim()) return; show(await make({ ...EXAMPLE(), topic: title.trim() })); }
  async function remove() {
    const map = open;
    if (!await confirmAction('Delete this mind map?', map.title, 'Delete')) return;
    clearTimeout(saving); saving = null;
    await invoke('mindmap_delete', { id: map.id });
    all = all.filter((x) => x !== map); open = null;
    show(latest()[0] ?? null);
  }

  /** The map as a PNG, twice as large as on the screen, for slides and documents. */
  async function picture() {
    const map = mind.map, css = await (await fetch('vendor/mind-elixir.css')).text(), look = getComputedStyle(mind.container), w = map.offsetWidth, h = map.offsetHeight, copy = map.cloneNode(true);
    copy.style.transform = 'none';
    copy.querySelectorAll('.selected').forEach((x) => x.classList.remove('selected'));
    // The buttons that fold a branch are of no use in a picture; closed ones still say how much is hidden.
    copy.querySelectorAll('.me-epd.minus').forEach((x) => x.remove());
    const vars = [...Object.keys(VARS), '--text', '--raised', '--line'].map((x) => `${x}:${look.getPropertyValue(x)}`).join(';'), box = el('div', { className: 'map-container' });
    box.setAttribute('style', `${vars};color-scheme:${getComputedStyle(document.documentElement).colorScheme};width:${w}px;height:${h}px`);
    box.append(el('style', { textContent: css + STYLE }), copy);
    const scale = Math.min(2, 8000 / Math.max(w, h)), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(box)}</foreignObject></svg>`, img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const c = el('canvas', { width: Math.round(w * scale), height: Math.round(h * scale) }), g = c.getContext('2d');
    g.fillStyle = getComputedStyle(document.documentElement).colorScheme.includes('light') && !matchMedia('(prefers-color-scheme: dark)').matches ? '#fff' : '#161b26';
    g.fillRect(0, 0, c.width, c.height); g.scale(scale, scale); g.drawImage(img, 0, 0);
    const data = c.toDataURL('image/png').split(',')[1];
    await invoke('save_copy', { path: `${open.title}.png`, data, name: `${open.title.replace(/[\\/:*?"<>|\n]/g, ' ').trim().slice(0, 80) || 'mind map'}.png` });
    return data.length;
  }

  // ---- Presenting ----

  function present() {
    take();
    if (!open) return;
    const main = open.data.nodeData.children ?? [], colorOf = (i) => main[i]?.branchColor ?? COLORS[i % COLORS.length];
    const list = slides(open.data.nodeData), stage = el('div', { className: 'show-stage' }), dots = el('div', { className: 'show-dots' });
    const turn = (shape, title, by) => el('button', { type: 'button', className: `show-turn ${by < 0 ? 'before' : 'after'}`, title, ariaLabel: title, onclick: () => go(at + by) }, icon(shape));
    const box = el('dialog', { className: 'mind-show', ariaLabel: 'Presentation', tabIndex: -1 }, stage, turn('left', 'Back', -1), turn('right', 'Next', 1), dots, el('button', { type: 'button', className: 'show-end', title: 'End (Esc)', ariaLabel: 'End the presentation', onclick: () => box.close() }, icon('close')));
    let at = 0;
    function go(next) {
      at = Math.max(0, Math.min(list.length - 1, next));
      const x = list[at], many = x.parts.length, first = at === 0;
      stage.style.setProperty('--c', first ? COLORS[0] : colorOf(x.color));
      stage.className = `show-stage ${first ? 'first' : ''} ${many > 6 ? 'many' : many > 3 ? 'some' : 'few'}`;
      stage.replaceChildren(el('div', {}, ...(x.way.length ? [el('p', { className: 'show-way', textContent: x.way.join('  ›  ') })] : []), el('h1', { textContent: x.topic })),
        el('div', { className: 'show-parts' }, ...x.parts.map((p) => {
          const to = list.findIndex((y) => y.id === p.id), node = el(to > 0 ? 'button' : 'div', { className: 'show-part', ...(to > 0 ? { type: 'button', onclick: () => go(to) } : {}) }, el('strong', { textContent: p.topic }), ...(!first && p.below.length ? [el('ul', {}, ...p.below.slice(0, 5).map((t) => el('li', { textContent: t })), ...(p.below.length > 5 ? [el('li', { textContent: `+${p.below.length - 5} more` })] : []))] : []));
          node.style.setProperty('--c', colorOf(p.color));
          return node;
        })));
      dots.replaceChildren(...list.map((_, i) => el('button', { type: 'button', title: list[i].topic, ariaLabel: list[i].topic, ariaCurrent: String(i === at), onclick: () => go(i) })));
      box.querySelector('.before').disabled = at === 0; box.querySelector('.after').disabled = at === list.length - 1;
      // What had the keyboard is gone or switched off now; without it, the arrow keys would do nothing.
      if (!box.contains(document.activeElement) || document.activeElement.disabled) box.focus({ preventScroll: true });
      // Long texts get smaller until everything is on the screen.
      let size = 1;
      stage.style.setProperty('--size', size);
      while (size > 0.4 && (stage.scrollHeight > stage.clientHeight + 1 || stage.scrollWidth > stage.clientWidth + 1)) stage.style.setProperty('--size', size -= 0.05);
    }
    const resized = () => go(at);
    box.onkeydown = (e) => {
      const by = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[e.key];
      e.stopPropagation();
      if (by && !(e.key === ' ' && e.target.matches('.show-part'))) { e.preventDefault(); go(at + by); }
      if (e.key === 'Home') go(0);
      if (e.key === 'End') go(list.length - 1);
    };
    box.onclose = () => { removeEventListener('resize', resized); box.remove(); full(false); board.focus?.(); };
    document.body.append(box);
    box.showModal();
    full(true);
    addEventListener('resize', resized);
    go(0);
  }
  // Keys and the wheel belong to the map while it is used, not to the shortcuts of the app.
  board.addEventListener('keydown', (e) => { if (e.key === 'F5') return; if (e.key !== 'Escape' || e.target.isContentEditable || e.target.matches('input, [contenteditable]')) e.stopPropagation(); });
  board.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  addEventListener('keydown', (e) => { if (e.key === 'F5' && page.isConnected && open) { e.preventDefault(); if (!document.querySelector('.mind-show')) present(); } });

  // Whoever leaves the window may close it next.
  addEventListener('blur', () => { if (saving) flush(); });

  return {
    on: () => page.isConnected, picture, flush,
    async open(id = null) { await flush(); await load(); shown(page); show(all.find((x) => x.id === (id ?? open?.id)) ?? latest()[0] ?? null); },
    /** The agents' tool. */
    async answer({ action, title, outline, replace }) {
      if (page.isConnected) { take(); await flush(); }
      await load();
      if (action === 'list') return { text: all.map((x) => `- ${x.title}`).join('\n') || 'There are none yet.' };
      const old = find(title);
      if (action === 'read') { if (!old) throw 'There is no mind map with this title. Use list.'; return { text: toOutline(old.data.nodeData) }; }
      if (action !== 'show') throw 'The action is show, read or list.';
      if (!String(title ?? '').trim() || !String(outline ?? '').trim()) throw 'Give a title and an outline.';
      if (old && !replace) throw 'There is one with this title, which the user may have changed. Read it first, then send the whole new outline with replace, or choose another title.';
      const node = { ...fromOutline(outline, String(title).trim()), topic: String(title).trim() };
      if (!node.children.length) throw 'The outline has no branches. Write an indented list, one topic on each line.';
      let map = old;
      if (old) { Object.assign(old, { at: Date.now(), data: { nodeData: node } }); await write(old); } else map = await make(node);
      if (page.isConnected) show(map);
      return { map, text: 'It is saved. The user sees a card that opens it.' };
    },
  };
}
/** Larger letters than the library uses, also in pictures. */
const STYLE = '.map-container .me-root .me-tpc{font-size:27px;font-weight:650}.map-container .me-main>.me-wrapper>.me-parent>.me-tpc{font-size:20px;font-weight:600}.map-container .me-children .me-tpc{font-size:17px}.map-container .me-tpc{max-width:380px}';
document.head?.append(el('style', { textContent: STYLE }));
