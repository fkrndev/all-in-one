// A stand-in for whisper.cpp's server: answers with how long the sound was. Used through `AIO_SPEECH`.
import { createServer } from 'node:http';

const option = (name) => process.argv[process.argv.indexOf(name) + 1];
let n = 0;
setTimeout(() => createServer((q, r) => {
  const parts = [];
  q.on('data', (d) => parts.push(d)).on('end', () => {
    const body = Buffer.concat(parts), wav = body.indexOf('RIFF'), seconds = body.readUInt32LE(wav + 40) / 32000, language = /name="language"\r\n\r\n(\w+)/.exec(body.toString('latin1'))[1];
    if (q.url !== `${option('--request-path')}/inference`) { r.statusCode = 404; return r.end(); }
    setTimeout(() => r.end(JSON.stringify({ text: ` part ${++n} (${language}, ${Math.round(seconds)} s).\n` })), 300);
  });
}).listen(Number(option('--port')), '127.0.0.1'), 300);
