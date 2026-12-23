// Modified for the Soundflight unified editor. See NOTICES.md at the project root.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';
import * as planner from './planner.mjs';
import { createHueController } from './hue.mjs';

const require = createRequire(import.meta.url);
const three = resolve(require.resolve('three'), '..');
const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const videoMime = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const safeVideoName = /^[a-zA-Z0-9._-]+\.(mp4|webm|mov)$/i;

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

// Tests can pass an ephemeral port (0) and a stand-in for speech and planning models.
export function serve(port = 0, ai = planner, hue = createHueController()) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid loopback port');
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0],
      file = resolve(root, path === '/' ? 'index.html' : path.slice(1)),
      host = '127.0.0.1:' + server.address().port;
    if (req.headers.host !== host || !file.startsWith(root)) return res.writeHead(403).end();
    if (req.method === 'GET' && path === '/api/stage-videos') {
      const videoDir = process.env.SOUNDFLIGHT_VIDEO_DIR ? resolve(process.env.SOUNDFLIGHT_VIDEO_DIR) : null;
      if (!videoDir) {
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ videos: [] }));
      }
      try {
        const entries = await readdir(videoDir);
        const videos = [];
        for (const name of entries.sort()) {
          if (!safeVideoName.test(name)) continue;
          const st = await stat(resolve(videoDir, name));
          if (st.isFile()) videos.push({ name, size: st.size, url: '/api/stage-video?file=' + encodeURIComponent(name) });
        }
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ videos }));
      } catch {
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ videos: [] }));
      }
    }
    if (['GET', 'HEAD'].includes(req.method) && path === '/api/stage-video') {
      const videoDir = process.env.SOUNDFLIGHT_VIDEO_DIR ? resolve(process.env.SOUNDFLIGHT_VIDEO_DIR) : null;
      const q = new URL(req.url, 'http://' + host).searchParams;
      const name = q.get('file') || '';
      if (!videoDir || !safeVideoName.test(name)) return res.writeHead(404).end();
      const target = resolve(videoDir, name);
      if (!target.startsWith(videoDir + '/')) return res.writeHead(403).end();
      try {
        const st = await stat(target);
        const ct = videoMime[extname(target).toLowerCase()] || 'video/mp4';
        const range = req.headers.range;
        if (range) {
          const m = range.match(/bytes=(\d+)-(\d*)/);
          const start = m ? Number(m[1]) : 0;
          const end = m && m[2] ? Math.min(st.size - 1, Number(m[2])) : st.size - 1;
          if (start > end || start >= st.size) return res.writeHead(416).end();
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${st.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': ct,
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') return res.end();
          return createReadStream(target, { start, end }).pipe(res);
        }
        res.writeHead(200, {
          'Content-Length': st.size,
          'Accept-Ranges': 'bytes',
          'Content-Type': ct,
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') return res.end();
        return createReadStream(target).pipe(res);
      } catch {
        return res.writeHead(404).end();
      }
    }
    if (req.method === 'GET' && path === '/api/hue/status') {
      try {
        const data = await hue.status();
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(data));
      } catch (error) {
        return res
          .writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ error: error.message }));
      }
    }
    if (req.method === 'POST') {
      if (req.headers.origin !== 'http://' + host) return res.writeHead(403).end();
      return api(path, req, res, ai, hue);
    }
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(403).end();
    try {
      const vendor = ['/vendor/three.module.js', '/vendor/three.core.js'].includes(path);
      const data = await readFile(vendor ? resolve(three, path.slice(8)) : file);
      res
        .writeHead(200, {
          'Content-Type': (mime[extname(file)] || 'text/plain') + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; form-action 'none'",
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.on('close', () => {
    ai.stop();
    hue.close?.();
  });
  return server.listen(port, '127.0.0.1');
}

async function api(path, req, res, ai, hue) {
  const send = (status, data) =>
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(data));
  try {
    if (path === '/api/hue/discover') {
      return send(200, await hue.discover());
    }
    if (path === '/api/hue/pair') {
      const raw = await body(req, 10000);
      const { bridgeIp } = raw.length ? JSON.parse(raw) : {};
      return send(200, await hue.pair(bridgeIp));
    }
    if (path === '/api/hue/areas') {
      return send(200, await hue.refreshAreas());
    }
    if (path === '/api/hue/start') {
      const raw = await body(req, 10000);
      const { areaId } = raw.length ? JSON.parse(raw) : {};
      return send(200, await hue.startStream(areaId));
    }
    if (path === '/api/hue/stop') {
      return send(200, await hue.stopStream());
    }
    if (path === '/api/hue/frame') {
      const raw = await body(req, 16000);
      const { channels } = raw.length ? JSON.parse(raw) : {};
      return send(200, hue.sendFrame(channels));
    }
    if (path === '/api/hue/test') {
      const raw = await body(req, 10000);
      const { areaId } = raw.length ? JSON.parse(raw) : {};
      return send(200, await hue.testWave(areaId));
    }
    if (path === '/api/hue/forget') {
      return send(200, await hue.forget());
    }
    if (path === '/api/warm') {
      ai.warm();
      return send(200, {});
    }
    if (path === '/api/hear') {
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT !== undefined ? Number(process.env.PORT) : 4797;
  const server = serve(port);
  server.on('listening', () =>
    console.log(`Soundflight Song Editor http://127.0.0.1:${server.address().port}/`),
  );
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      planner.stop();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1500).unref();
    });
}
