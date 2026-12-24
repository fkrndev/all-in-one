// Menjalankan tes di jendela Duet yang sebenarnya, dengan Devin tiruan (tanpa kuota). Hanya Windows.
//   node tests/window/run.mjs            semua tes
//   node tests/window/run.mjs main env   hanya yang disebut
import { spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, mkdirSync, realpathSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..'), here = import.meta.dirname;
const names = process.argv.length > 2 ? process.argv.slice(2) : ['main', 'env', 'panel', 'question', 'auto', 'alarm', 'term', 'letters', 'tones'];
// Port debug hanya ada di build tes; aplikasi rilis tidak membukanya.
const window = { title: 'Duet (tes)', width: 1366, height: 729, decorations: false, backgroundColor: '#191919', additionalBrowserArgs: '--remote-debugging-port=9333' };
const now = new Date();
utimesSync(join(root, 'src-tauri/src/main.rs'), now, now);
const build = spawnSync('cargo', ['build', '-p', 'duet'], { cwd: root, stdio: 'inherit', env: { ...process.env, TAURI_CONFIG: JSON.stringify({ app: { windows: [window] } }) } });
if (build.status) process.exit(build.status);

const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'duet-'))), exe = join(dir, 'duet-tes.exe');
mkdirSync(join(dir, 'playground'));
copyFileSync(join(root, 'target/debug/duet.exe'), exe);
let failed = 0;
for (const name of names) {
  console.log(`\n== ${name}`);
  const env = { ...process.env, DUET_DEVIN: join(root, 'tests/fake-devin.cmd'), FAKE_DEVIN_STATE: join(dir, 'fake.json') };
  if (spawnSync(process.execPath, [join(here, `${name}.mjs`), exe, dir], { stdio: 'inherit', env }).status) failed++;
}
console.log(failed ? `\n${failed} tes gagal. Gambar jendelanya ada di ${dir}` : '\nSemua tes lolos.');
process.exit(failed ? 1 : 0);
