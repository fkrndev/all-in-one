// A stand-in for the code map: writes down what it is asked to index.
import { appendFileSync } from 'node:fs';
if (process.argv[2] === 'cli') appendFileSync(process.env.FAKE_MAP_LOG, `${process.argv.slice(4).join(' ')}\n`);
