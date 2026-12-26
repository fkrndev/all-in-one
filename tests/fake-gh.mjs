// A stand-in for the GitHub CLI: its pull request only exists in the file FAKE_GH_STATE. Used through `AIO_GH`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const file = process.env.FAKE_GH_STATE, args = process.argv.slice(2), option = (n) => args[args.indexOf(n) + 1];
const read = () => JSON.parse(readFileSync(file, 'utf8')), save = (more) => writeFileSync(file, JSON.stringify({ ...read(), ...more }));
if (args[0] === 'pr' && args[1] === 'view') {
  if (!existsSync(file)) { console.error('no pull requests found for branch "x"'); process.exit(1); }
  console.log(readFileSync(file, 'utf8'));
} else if (args[0] === 'pr' && args[1] === 'create') {
  const body = readFileSync(0, 'utf8');
  writeFileSync(file, JSON.stringify({ number: 7, title: option('--title'), body, url: 'https://github.com/x/y/pull/7', state: 'OPEN', isDraft: args.includes('--draft'), headRefOid: 'aaa', headRefName: 'feature/name', mergeable: 'MERGEABLE', autoMergeRequest: null, statusCheckRollup: [{ name: 'test', conclusion: 'FAILURE', detailsUrl: 'https://github.com/x/y/runs/1' }, { name: 'build', conclusion: 'SUCCESS' }] }));
  console.log('https://github.com/x/y/pull/7');
} else if (args[0] === 'pr' && args[1] === 'merge') save({ autoMergeRequest: args.includes('--auto') ? { mergeMethod: args.at(-1) } : null });
else if (args[0] === 'repo') console.log('{"squashMergeAllowed":false,"mergeCommitAllowed":true}');
else if (args[0] === 'api') {
  const path = args[1];
  if (path.includes('/issues?state=open')) console.log(existsSync(`${file}.issues`) ? readFileSync(`${file}.issues`, 'utf8') : '[]');
  else if (path === 'user') console.log('{"login":"me"}');
  else if (path.endsWith('/permission')) console.log(JSON.stringify({ permission: path.includes('/alex/') ? 'write' : 'read' }));
  else console.log(JSON.stringify(path.includes('/pulls/7/comments') ? read().comments ?? [] : []));
} else process.exit(2);
