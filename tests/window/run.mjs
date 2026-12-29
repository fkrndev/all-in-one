// Runs the tests in the real All in One Code window, with a stand-in for Devin (no quota). Windows only.
//   node tests/window/run.mjs            all tests
//   node tests/window/run.mjs main env   only those named
import { spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, mkdirSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..'), here = import.meta.dirname;
const names = process.argv.length > 2 ? process.argv.slice(2) : ['main', 'env', 'panel', 'code', 'edit', 'turns', 'messages', 'queue', 'search', 'waking', 'order', 'active', 'looks', 'backdrop', 'pictures', 'menu', 'narrow', 'question', 'extras', 'extras2', 'claude', 'switch', 'undo', 'git', 'compare', 'review', 'pulls', 'worktree', 'place', 'place-ssh', 'signin', 'setup', 'machine', 'rail', 'unsent', 'instructions', 'recovery', 'find', 'update', 'auto', 'api', 'notes', 'subagent', 'shells', 'comeback', 'codex', 'accounts', 'several', 'charts', 'spending', 'muse', 'assist', 'whatsapp', 'portraits', 'chat-watch', 'steps', 'speech', 'onward', 'helpers', 'forms', 'wake', 'cut', 'alarm', 'term', 'letters', 'tones', 'dictate', 'audio', 'call', 'map', 'mapped', 'connect', 'plugins', 'rules', 'split', 'keys', 'windows', 'many', 'long', 'smooth', 'preview', 'server', 'crash', 'team', 'outside', 'schedule', 'propose', 'cross', 'computer', 'console'];
// Outside the screen and without taking the focus, so it does not disturb whoever uses the computer. SHOW=1 shows it.
const away = process.env.SHOW ? {} : { x: -4000, y: 0, focus: false, skipTaskbar: true };
// The debugging port only exists in test builds; the released app does not open it.
const window = { create: false, title: 'All in One Code (test)', width: 1366, height: 729, decorations: false, backgroundColor: '#15171e', additionalBrowserArgs: '--remote-debugging-port=9333 --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding', ...away };
// Only in test builds: the alarm test hides its window, so it is not picked with Alt+Tab.
const hiding = { identifier: 'test', windows: ['main'], permissions: ['core:window:allow-hide'] };
const now = new Date();
utimesSync(join(root, 'src-tauri/src/main.rs'), now, now);
const build = spawnSync('cargo', ['build', '-p', 'all-in-one-code'], { cwd: root, stdio: 'inherit', env: { ...process.env, TAURI_CONFIG: JSON.stringify({ app: { windows: [window], security: { capabilities: ['default', hiding] } } }) } });
if (build.status) process.exit(build.status);

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aio-'))), exe = join(dir, 'aio-test.exe');
mkdirSync(join(dir, 'playground'));
copyFileSync(join(root, 'target/debug/all-in-one-code.exe'), exe);
let failed = 0;
for (const name of names) {
  console.log(`\n== ${name}`);
  const env = { ...process.env, AIO_DEVIN_CONFIG: join(dir, 'config-devin'), AIO_CLAUDE_CONFIG: join(dir, 'config-claude'), ...(process.env.REAL_DEVIN ? {} : { AIO_DEVIN: join(root, 'tests/fake-devin.cmd') }), AIO_LSP: join(root, 'tests/fake-lsp.cmd'), FAKE_LSP_LOG: join(dir, 'lsp.txt'), AIO_EGO: join(root, 'tests/fake-ego.cmd'), AIO_DEVIN_SITE: 'http://127.0.0.1:9334/', FAKE_DEVIN_STATE: join(dir, 'fake.json'), AIO_CLAUDE: join(root, 'tests/fake-claude.cmd'), ...(process.env.REAL_CODEX ? {} : { AIO_CODEX: join(root, 'tests/fake-codex.cmd') }), FAKE_CODEX_STATE: join(dir, 'fake-codex.json'), ...(process.env.REAL_MUSE ? {} : { AIO_MUSE: join(root, 'tests/fake-muse.cmd'), AIO_MUSE_HOME: join(dir, 'config-muse'), AIO_MUSE_SITE: 'http://127.0.0.1:9335/' }), FAKE_MUSE_STATE: join(dir, 'fake-muse.json'), AIO_WHATSAPP_HOME: join(dir, 'whatsapp'), AIO_WHATSAPP_PRETEND: join(dir, 'whatsapp.log'), AIO_CODEX_HOME: join(dir, 'config-codex'), ANTHROPIC_API_KEY: 'key-fake', AIO_GH: join(root, 'tests/fake-gh.cmd'), AIO_EDITOR: join(root, 'tests/fake-editor.cmd'), FAKE_EDITOR_LOG: join(dir, 'editor.txt'), FAKE_GH_STATE: join(dir, 'fake-gh.json'),
    // Never run by the stand-ins; it only has to be a file that exists, so the real one is not downloaded.
    ...(process.env.REAL_CODE_MAP ? {} : { AIO_CODE_MAP: join(root, 'tests/fake-devin.cmd') }), ...(process.env.REAL_CHROME ? {} : { AIO_CHROME: join(root, 'tests/fake-chrome.cmd') }), FAKE_CLAUDE_STATE: join(dir, 'fake-claude.json'), ...(process.env.REAL_SDK ? {} : { AIO_SDK: join(root, 'tests/fake-sdk.mjs') }), FAKE_SDK_STATE: join(dir, 'fake-sdk.json'), ...(name === 'setup' ? { AIO_CLAUDE: join(dir, 'late-claude.cmd'), AIO_CODEX: join(dir, 'late-codex.cmd'), AIO_SETUP: join(root, 'tests/fake-setup.cmd'), FAKE_SETUP: dir } : {}), ...(['connect', 'plugins'].includes(name) ? { FAKE_MCP_LOG: join(dir, 'fake-mcp.log') } : {}) };
  if (spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', join(here, `${name}.mjs`), exe, dir], { stdio: 'inherit', env }).status) failed++;
}
// Pictures and data only help to find the cause of a failure. KEEP=1 keeps them after success too.
if (!failed && !process.env.KEEP) try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log(`The test folder was not deleted: ${e.message}`); }
console.log(failed ? `\n${failed} failed. Pictures of the window are in ${dir}` : '\nAll tests passed.');
process.exit(failed ? 1 : 0);
