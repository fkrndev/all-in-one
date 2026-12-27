// What is typed but not sent yet, for each session. It stays when another session is opened and when the app is closed.

const MOST = 100, WAIT = 300;

/** `box` is the message box; `store` keeps things between starts. Pictures are too large for it, so they last until the app is closed. */
export function drafts({ store, box }) {
  const recent = new Map();
  let key = null, timer = null, loading = false;
  const saved = () => store.get('drafts', {});
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function put(of, draft) {
    if (draft && (draft.text.trim() || draft.attachments.length)) recent.set(of, draft); else recent.delete(of);
    const all = saved(), { [of]: old, ...rest } = all, text = draft?.text.trim() ? draft.text : '', files = (draft?.attachments ?? []).filter((a) => !a.data);
    const next = text || files.length ? { text, ...(files.length ? { files } : {}) } : undefined;
    if (same(old, next)) return;
    // The newest are last, and the oldest go first when there are too many.
    try { store.set('drafts', Object.fromEntries([...Object.entries(rest), ...(next ? [[of, next]] : [])].slice(-MOST))); } catch { /* The storage is full; the text still stays until the app is closed. */ }
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (key !== null) put(key, box.draft());
  }

  return {
    flush,
    /** The message box changed. */
    changed() { if (loading || key === null) return; clearTimeout(timer); timer = setTimeout(flush, WAIT); },
    /** Another session is on the screen: keeps what was typed for the last one and brings back what belongs to this one. */
    use(next) {
      if (next === key) return;
      flush();
      // Typed before there was any session, so it belongs to the first one.
      const early = key === null && !box.isEmpty();
      key = next;
      if (early) return flush();
      const old = recent.get(next) ?? (({ text, files = [] } = {}) => ({ text: text ?? '', attachments: files }))(saved()[next]);
      loading = true;
      if (old.text || old.attachments.length) box.restore(old); else if (!box.isEmpty() || box.draft().text) box.clear();
      loading = false;
    },
    /** The same conversation has another name now, with what is in the box. */
    move(from, to) {
      if (from === to) return;
      if (key === from) { flush(); key = to; put(from, null); return flush(); }
      const draft = recent.get(from) ?? (saved()[from] && { text: saved()[from].text, attachments: saved()[from].files ?? [] });
      put(from, null);
      if (draft) put(to, draft);
    },
    drop(of) { if (of === key) { clearTimeout(timer); key = null; } put(of, null); },
  };
}
