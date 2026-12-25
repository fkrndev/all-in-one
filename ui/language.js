// Devin's tools that ask the language server of a project. The user allows each server once per session, because it runs on their computer.
export const TOOLS = ['definition', 'references', 'describe', 'symbols', 'problems'];

/** `allow(s, about)` asks the user; `invoke` reaches the Rust side. */
export function language({ find, invoke, allow }) {
  const say = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });
  return {
    async answer({ caller, tool, args = {} }) {
      const s = find(caller);
      if (!s) return say('This session is not open in All in One Code.', true);
      if (!TOOLS.includes(tool)) return say(`Unknown tool: ${tool}`, true);
      const file = String(args.file ?? '').trim(), folders = [s.cwd, ...s.folders], line = Number(args.line);
      if (!file) return say('Give the file.', true);
      if (!['symbols', 'problems'].includes(tool) && !(Number.isSafeInteger(line) && line > 0)) return say('Give the line, counted from 1.', true);
      const about = await invoke('lsp_about', { folders, file });
      if (!about.server) return say(`The language server for ${about.language} is not installed, so use your own search for now. If the user wants it, it can be installed with: ${about.install}`, true);
      const key = `${about.server} ${about.path}`;
      if (!s.servers?.has(key)) {
        if (!await allow(s, about)) return say(`The user did not allow you to start ${about.server}. Use your own search instead.`, true);
        (s.servers ??= new Set()).add(key);
      }
      return say(await invoke('lsp_ask', { folders, action: tool, file, line: line || null, symbol: args.symbol == null ? null : String(args.symbol), query: args.query == null ? null : String(args.query) }));
    },
  };
}
