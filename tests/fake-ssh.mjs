// A stand-in for ssh: runs the command in WSL, the way a remote login shell would. Used through AIO_SSH and AIO_SSH_FIRST.
import { spawn } from 'node:child_process';
const args = process.argv.slice(2), command = args.at(-1), host = args.at(-2), terminal = args.includes('-t');
if (host === 'locked') { console.error('me@locked: Permission denied (publickey).'); process.exit(255); }
if (host === 'unknown') { console.error('Host key verification failed.'); process.exit(255); }
if (!terminal && !args.includes('BatchMode=yes')) { console.error('would ask for a password'); process.exit(255); }
const child = spawn('wsl.exe', ['-d', process.env.AIO_TEST_DISTRO ?? 'Ubuntu-24.04', '--exec', 'bash', '-c', command], { stdio: 'inherit', windowsHide: true });
child.on('exit', (code) => process.exit(code ?? 1));
