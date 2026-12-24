// The same as place.mjs, over a stand-in for ssh.
process.env.PLACE = 'ssh';
await import('./place.mjs');
