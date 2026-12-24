// GitHub CLI tiruan: pull request-nya hanya ada di berkas FAKE_GH_STATE. Dipakai lewat `AIO_GH`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const file = process.env.FAKE_GH_STATE, args = process.argv.slice(2), option = (n) => args[args.indexOf(n) + 1];
if (args[0] === 'pr' && args[1] === 'view') {
  if (!existsSync(file)) { console.error('no pull requests found for branch "x"'); process.exit(1); }
  console.log(readFileSync(file, 'utf8'));
} else if (args[0] === 'pr' && args[1] === 'create') {
  const body = readFileSync(0, 'utf8');
  writeFileSync(file, JSON.stringify({ number: 7, title: option('--title'), body, url: 'https://github.com/x/y/pull/7', state: 'OPEN', isDraft: args.includes('--draft'), statusCheckRollup: [{ name: 'tes', conclusion: 'FAILURE', detailsUrl: 'https://github.com/x/y/runs/1' }, { name: 'build', conclusion: 'SUCCESS' }] }));
  console.log('https://github.com/x/y/pull/7');
} else process.exit(2);
