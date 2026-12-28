// Fetch only visible faces. Keep results in this window, including brief negative
// entries for private photos, so typing and redrawing a chat do not cause more lookups.
export function portraits(lookup, online) {
  const cache = new Map(), pending = new Map(), visible = new Map(), ids = new WeakMap();
  let next = 0, timer, generation = 0;
  function paint(box, who, src) {
    observer.unobserve(box);
    if (!src) return;
    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => { if (cache.get(who)?.src === src) box.prepend(img); };
    img.onerror = () => { if (cache.get(who)?.src === src) cache.set(who, { src: null, until: Date.now() + 60000 }); };
    img.src = 'data:image/jpeg;base64,' + src;
  }
  function pump() {
    clearTimeout(timer);
    timer = null;
    for (const [box, who] of visible) {
      if (!box.isConnected) { visible.delete(box); continue; }
      const hit = cache.get(who);
      if (hit?.until > Date.now()) {
        visible.delete(box);
        paint(box, who, hit.src);
        continue;
      }
      if (!online()) { visible.delete(box); continue; }
      if (pending.has(who) || pending.size >= 3) continue;
      if (next > Date.now()) { if (!timer) timer = setTimeout(pump, next - Date.now()); continue; }
      next = Date.now() + 200;
      const mine = generation;
      pending.set(who, lookup(who).catch((error) => {
        if (mine === generation && /429|rate.limit/i.test(String(error))) next = Date.now() + 60000;
        return null;
      }).then((src) => {
        if (mine !== generation) return;
        pending.delete(who);
        cache.delete(who);
        cache.set(who, { src, until: Date.now() + (src ? 1800000 : 180000) });
        let bytes = 0;
        for (const hit of cache.values()) bytes += hit.src?.length || 0;
        while (cache.size > 512 || bytes > 12 * 1024 * 1024) {
          const key = cache.keys().next().value;
          bytes -= cache.get(key).src?.length || 0;
          cache.delete(key);
        }
        pump();
      }));
    }
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && !target.querySelector('img')) visible.set(target, ids.get(target));
      else visible.delete(target);
    }
    pump();
  });
  return {
    observe(box, who) {
      if (!who?.includes('@')) return;
      const hit = cache.get(who);
      if (hit?.until > Date.now()) {
        if (hit.src) paint(box, who, hit.src);
        return;
      }
      ids.set(box, who);
      observer.observe(box);
    },
    clear() {
      generation++;
      next = 0;
      observer.disconnect();
      clearTimeout(timer);
      cache.clear();
      pending.clear();
      visible.clear();
    },
  };
}
