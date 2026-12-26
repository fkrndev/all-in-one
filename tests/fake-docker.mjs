// A stand-in for Docker with two containers; their state is kept in FAKE_DOCKER_STATE.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const file = process.env.FAKE_DOCKER_STATE, state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { aa11: 'running', bb22: 'exited' }, [verb, ...rest] = process.argv.slice(2), id = rest.at(-1);
if (verb === 'ps') for (const [ID, Names, Image] of [['aa11', 'shop-web', 'nginx'], ['bb22', 'shop-db', 'postgres:16']]) console.log(JSON.stringify({ ID, Names, Image, State: state[ID], Status: state[ID] === 'running' ? 'Up 2 hours' : 'Exited (0)', Ports: '' }));
else if (verb === 'logs') console.log(`log of ${id}: kiwi`);
else { state[id] = verb === 'stop' ? 'exited' : 'running'; writeFileSync(file, JSON.stringify(state)); console.log(id); }
