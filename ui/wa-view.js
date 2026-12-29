// Files of WhatsApp messages, shown large in the app: pictures, videos, sounds, PDFs and texts.
import { el } from './render.js';
import { icon } from './icons.js';
import { stage } from './ui.js';

const ENDS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'], video: ['mp4', 'm4v', 'mov', 'webm', '3gp', 'mkv'], audio: ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac'], pdf: ['pdf'], word: ['docx'],
  text: ['txt', 'md', 'csv', 'tsv', 'json', 'jsonl', 'log', 'xml', 'yml', 'yaml', 'toml', 'ini', 'conf', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'php', 'rb', 'sql', 'sh', 'ps1', 'srt', 'vtt', 'vcf', 'ics'],
};
const TYPES = { svg: 'image/svg+xml', jpg: 'image/jpeg', mov: 'video/mp4', m4v: 'video/mp4', mp3: 'audio/mpeg', m4a: 'audio/mp4' };
const MOST = 1_000_000;
const endOf = (name) => /\.([a-z0-9]+)$/i.exec(name ?? '')?.[1].toLowerCase() ?? '';

/** How a file can be shown here: by its message, its name, or what WhatsApp says about it. `''` when it cannot. */
export function showsAs({ kind, file, mime = '' }) {
  if (kind !== 'file') return kind === 'sticker' ? 'image' : ['image', 'video', 'audio'].includes(kind) ? kind : '';
  const end = endOf(file), named = Object.keys(ENDS).find((as) => ENDS[as].includes(end));
  if (named) return named;
  // A name that says something else is believed.
  if (end && !/^\d+$/.test(end)) return '';
  return mime === 'application/pdf' ? 'pdf' : /^(image|video|audio|text)\//.exec(mime ?? '')?.[1] ?? '';
}
export const sizeOf = (bytes) => (!bytes ? '' : bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/**
 * `list`: `{ as, name, file, small, loops, load(), words(), save() }`. `load` gives the bytes, `words` the text of a Word document, `small` is a
 * picture to look at meanwhile. A click beside it, Esc and the cross close it.
 */
export function look(list, at = 0) {
  const name = el('span'), room = el('div', { className: 'viewer-room' });
  const round = (className, title, shape, run) => el('button', { type: 'button', className, title, ariaLabel: title, onclick: (e) => { e.stopPropagation(); run(); } }, icon(shape));
  const box = el('dialog', { className: 'viewer wa-viewer', ariaLabel: 'File' }, room, round('viewer-close', 'Close (Esc)', 'close', () => box.close()), ...(list[at].save ? [round('viewer-close viewer-save', 'Save as…', 'save', () => list[at].save())] : []),
    ...(list.length > 1 ? [round('viewer-turn before', 'Previous', 'left', () => go(at - 1)), round('viewer-turn after', 'Next', 'right', () => go(at + 1))] : []), el('div', { className: 'viewer-name' }, name));
  let turn = 0, address = '';
  function clear() { room.querySelector('video, audio')?.pause(); room.replaceChildren(); if (address) URL.revokeObjectURL(address); address = ''; }
  const sorry = (text) => el('p', { className: 'viewer-sorry', textContent: text });
  const cannot = (as) => () => room.replaceChildren(sorry(`This ${as} cannot be played here. Save it to open it in another program.`));

  async function made({ as, name: label, file, loops, load, words }) {
    if (as === 'word') return el('pre', { textContent: await words() });
    const bytes = await load();
    if (as === 'text') return el('pre', { textContent: new TextDecoder().decode(bytes.slice(0, MOST)) + (bytes.byteLength > MOST ? '\n\n[The rest is left out. Save the file to see all of it.]' : '') });
    const end = endOf(file);
    return (url) => {
      address = url(new Blob([bytes], { type: as === 'pdf' ? 'application/pdf' : TYPES[end] ?? (as === 'video' ? 'video/mp4' : `${as}/${end || 'octet-stream'}`) }));
      if (as === 'pdf') return el('iframe', { src: address, title: label });
      if (as === 'image') return el('img', { src: address, alt: label, onerror: cannot('picture'), onclick: () => box.classList.toggle('real') });
      return el(as, { src: address, controls: true, autoplay: true, loop: Boolean(loops), onerror: cannot(as) });
    };
  }
  async function go(next) {
    at = (next + list.length) % list.length;
    const mine = ++turn, item = list[at];
    clear();
    box.classList.remove('real');
    name.textContent = [item.name, list.length > 1 ? `${at + 1} of ${list.length}` : ''].filter(Boolean).join(' · ');
    room.replaceChildren(...(item.small ? [el('img', { className: 'viewer-small', src: item.small, alt: '' })] : []), el('p', { className: 'viewer-wait', role: 'status', textContent: 'Loading…' }));
    try {
      const node = await made(item);
      if (mine !== turn) return;
      room.replaceChildren(typeof node === 'function' ? node((blob) => URL.createObjectURL(blob)) : node);
    } catch (e) { if (mine === turn) room.replaceChildren(sorry(String(e?.message ?? e))); }
  }
  box.onclick = (e) => { if (e.target === box || e.target === room) box.close(); };
  box.onkeydown = (e) => {
    if (e.key === 'Escape') return e.stopPropagation();
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    // In a video, the arrows move within it.
    if (by && list.length > 1 && !e.target.closest?.('video, audio, pre')) { e.preventDefault(); go(at + by); }
  };
  box.onclose = () => { turn++; clear(); box.remove(); };
  stage.doc.body.append(box);
  box.showModal();
  go(at);
}
