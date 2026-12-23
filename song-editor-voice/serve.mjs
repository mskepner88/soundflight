import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';
import * as planner from './planner.mjs';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error('That was too long. Try a shorter description.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// Tests can pass a stand-in for the speech and planning models.
export function serve(port = 4797, ai = planner) {
  if (![4797, 0].includes(port)) throw Error('Use 4797 or an ephemeral test port');
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0],
      file = resolve(root, path === '/' ? 'index.html' : path.slice(1)),
      host = '127.0.0.1:' + server.address().port;
    if (req.headers.host !== host || !file.startsWith(root)) return res.writeHead(403).end();
    if (req.method === 'POST') {
      // Only this page may use the microphone text and planning calls.
      if (req.headers.origin !== 'http://' + host) return res.writeHead(403).end();
      return api(path, req, res, ai);
    }
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res
        .writeHead(200, {
          'Content-Type': (mime[extname(file)] || 'text/plain') + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; form-action 'none'",
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.on('close', () => ai.stop());
  return server.listen(port, '127.0.0.1');
}
async function api(path, req, res, ai) {
  const send = (status, data) =>
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
  try {
    if (path === '/api/warm') {
      ai.warm();
      return send(200, {});
    }
    if (path === '/api/hear') {
      // One minute of 16 kHz mono speech, with a little room.
      const pcm = await body(req, 2100000);
      if (pcm.length < 3200 || pcm.length % 2) return send(400, { error: 'I did not hear anything.' });
      return send(200, { text: await ai.hear(pcm) });
    }
    if (path === '/api/plan') {
      const { text, current, beat } = JSON.parse(await body(req, 100000));
      if (typeof text !== 'string' || !text.trim() || text.length > 2000)
        return send(400, { error: 'Describe it in up to 2,000 characters.' });
      const stop = new AbortController();
      res.on('close', () => stop.abort());
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      const limit = AbortSignal.any([stop.signal, AbortSignal.timeout(120000)]);
      try {
        for await (const event of ai.plan(text, current, beat, limit)) res.write(JSON.stringify(event) + '\n');
      } catch (error) {
        if (!stop.signal.aborted)
          res.write(
            JSON.stringify({
              error: error.name === 'TimeoutError' ? 'That took too long. Try again.' : error.message,
            }) + '\n',
          );
      }
      return res.end();
    }
    send(404, {});
  } catch (error) {
    if (!res.headersSent) send(400, { error: error.message });
    else res.end();
  }
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serve().on('listening', () => console.log('Soundflight Song Editor (voice) http://127.0.0.1:4797/'));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      planner.stop();
      process.exit(0);
    });
}
