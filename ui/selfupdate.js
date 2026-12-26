// Updating this app: the newest release from GitHub, installed once no agent works.

/** Whether version `a` is newer than `b`. */
export function newer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** `rest()` is true when nothing works or runs in the background; `leave()` keeps what is needed after the restart. */
export function selfUpdate({ invoke, version, rest, leave, changed, every = 2000 }) {
  let state = { phase: 'idle' }, timer = null, file = null;
  const tell = (next) => { state = next; changed(state); };
  async function install() {
    clearInterval(timer);
    timer = null;
    leave();
    tell({ phase: 'installing', text: 'Closing to install. The app opens again by itself.' });
    try { await invoke('app_install', { file }); } catch (e) { tell({ phase: 'failed', text: String(e) }); }
  }
  return {
    state: () => state,
    async check() {
      if (['downloading', 'waiting', 'installing'].includes(state.phase)) return;
      try {
        const [now, next] = await Promise.all([version(), invoke('app_newest')]);
        tell(newer(next, now) ? { phase: 'found', version: next, text: `Version ${next} is ready to install.` } : { phase: 'same', text: `Version ${now} is the latest.` });
      } catch (e) { tell({ phase: 'failed', text: String(e) }); }
    },
    /** Downloads, then waits until the agents are done. */
    async start() {
      if (state.phase !== 'found') return;
      const { version: next } = state;
      tell({ phase: 'downloading', text: `Downloading version ${next}…` });
      try { file = await invoke('app_download'); } catch (e) { return tell({ phase: 'failed', text: String(e) }); }
      if (rest()) return install();
      tell({ phase: 'waiting', version: next, text: `Version ${next} is installed as soon as all agents and background tasks are done.` });
      timer = setInterval(() => { if (rest()) install(); }, every);
    },
    now: () => (state.phase === 'waiting' ? install() : undefined),
    cancel() { if (state.phase !== 'waiting') return; clearInterval(timer); timer = null; tell({ phase: 'found', version: state.version, text: `Version ${state.version} is ready to install.` }); },
  };
}
