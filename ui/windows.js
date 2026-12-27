// Panels detached into windows of their own. Their content stays the same nodes of the main page, only moved to another document,
// so data, scroll position and edits come along.
import { el } from './render.js';
import { stage } from './ui.js';

let count = 0;

/**
 * `ready(doc)` sets up shortcuts and links in the new document, `zoom()` is the current size, `closed()` is called when
 * the window closes, before its content is gone.
 */
export function floating({ title, node, size = [900, 720], ready, zoom, resized, closed }) {
  const label = `panel-${Date.now()}-${++count}`, win = window.open(`about:blank#${label}`, label, `popup,width=${size[0]},height=${size[1]}`);
  if (!win) throw 'The window could not be opened.';
  const doc = win.document;
  let over = false;
  const rename = (text) => { doc.title = `${text} · All in One Code`; };
  function build() {
    doc.documentElement.lang = 'en';
    doc.head.replaceChildren(...[...document.querySelectorAll('link[rel=stylesheet]')].map((link) => { const copy = doc.createElement('link'); copy.rel = 'stylesheet'; copy.href = link.href; return copy; }));
    doc.body.className = 'floating';
    follow();
    const holder = el('section', { id: 'side' }, el('div', { className: 'side-body' }, node));
    doc.body.replaceChildren(holder);
    rename(title);
    ready(doc);
  }
  /** Theme and view follow the main window. */
  function follow() {
    doc.documentElement.style.colorScheme = document.documentElement.style.colorScheme;
    doc.documentElement.dataset.look = document.documentElement.dataset.look ?? 'blue';
    doc.body.dataset.view = document.body.dataset.view;
    doc.body.style.setProperty('--agent', document.body.style.getPropertyValue('--agent'));
    window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(label).then((w) => w?.setZoom(zoom())).catch(() => {});
  }
  const end = () => {
    if (over) return;
    over = true;
    clearInterval(timer);
    if (stage.doc === doc) stage.doc = document;
    document.adoptNode(node);
    // Closing from inside the page does not close the frame of the window along with it.
    setTimeout(() => window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(label).then((w) => w?.destroy()).catch(() => {}), 200);
    closed();
  };
  build();
  win.addEventListener('pagehide', end);
  win.addEventListener('beforeunload', end);
  win.addEventListener('resize', () => resized?.());
  win.addEventListener('focus', () => { stage.doc = doc; });
  // A safeguard for when the window disappears without a word.
  const timer = setInterval(() => { if (win.closed) end(); }, 1000);
  return { label, rename, follow, focus: () => win.focus(), close: () => { end(); win.close(); } };
}
