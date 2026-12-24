// Panel yang dilepas menjadi jendela sendiri. Isinya tetap simpul yang sama dari halaman utama, hanya dipindah ke dokumen lain,
// jadi datanya, gulirannya, dan suntingannya ikut.
import { el } from './render.js';
import { stage } from './ui.js';

let count = 0;

/**
 * `ready(doc)` memasang pintasan dan tautan di dokumen barunya, `zoom()` ukuran tampilan sekarang, `closed()` dipanggil saat
 * jendelanya ditutup, sebelum isinya hilang.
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
  /** Tema dan mode tampilannya mengikuti jendela utama. */
  function follow() {
    doc.documentElement.style.colorScheme = document.documentElement.style.colorScheme;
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
    // Ditutup dari dalam halaman tidak ikut menutup bingkai jendelanya.
    setTimeout(() => window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(label).then((w) => w?.destroy()).catch(() => {}), 200);
    closed();
  };
  build();
  win.addEventListener('pagehide', end);
  win.addEventListener('beforeunload', end);
  win.addEventListener('resize', () => resized?.());
  win.addEventListener('focus', () => { stage.doc = doc; });
  // Pengaman kalau jendelanya hilang tanpa kabar.
  const timer = setInterval(() => { if (win.closed) end(); }, 1000);
  return { rename, follow, focus: () => win.focus(), close: () => { end(); win.close(); } };
}
