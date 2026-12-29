// Modified for the Soundflight unified editor. See NOTICES.md at the project root.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { delimiter, extname, resolve } from 'node:path';
import * as planner from './planner.mjs';
import { createHueController } from './hue.mjs';

const require = createRequire(import.meta.url);
const three = resolve(require.resolve('three'), '..');
const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const videoMime = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
const safeVideoName = /^[a-zA-Z0-9._-]+\.(mp4|webm|mov)$/i;
const safeFlightName = /^[a-zA-Z0-9._-]+\.flight$/i;

function getFlightDirs() {
  const raw = process.env.SOUNDFLIGHT_FLIGHTS_DIR || '';
  return raw
    .split(delimiter)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => resolve(s));
}

function normalizeStem(name) {
  return name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[_-]+/g, '-');
}

function formatFlightLabel(filename) {
  const stem = filename.replace(/\.flight$/i, '');
  const minor = new Set(['a', 'an', 'and', 'in', 'of', 'on', 'or', 'the', 'to', 'vs']);
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w, i) => {
      if (/^v\d+$/i.test(w)) return w.toLowerCase();
      const lower = w.toLowerCase();
      if (i > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

async function listStageVideoMap() {
  const videoDir = process.env.SOUNDFLIGHT_VIDEO_DIR ? resolve(process.env.SOUNDFLIGHT_VIDEO_DIR) : null;
  const exact = new Map();
  const base = new Map();
  if (!videoDir) return { exact, base };
  try {
    const entries = await readdir(videoDir);
    for (const name of entries.sort()) {
      if (!safeVideoName.test(name)) continue;
      try {
        const st = await stat(resolve(videoDir, name));
        if (!st.isFile()) continue;
        const norm = normalizeStem(name);
        const info = { name, size: st.size, url: '/api/stage-video?file=' + encodeURIComponent(name) };
        if (!exact.has(norm)) exact.set(norm, info);
        const stripped = norm.replace(/-full$/, '');
        if (stripped !== norm && !base.has(stripped)) base.set(stripped, info);
      } catch {
        /* ignore broken symlinks */
      }
    }
  } catch {
    /* ignore missing video dir */
  }
  return { exact, base };
}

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

async function readManifestEntries(dirs) {
  const manifestOrder = new Map();
  const manifestLabels = new Map();
  const unlistedFiles = new Set();
  const unlistedStems = new Set();
  let orderIdx = 0;
  for (const dir of dirs) {
    try {
      const rawManifest = await readFile(resolve(dir, 'flights.json'), 'utf8');
      const parsed = JSON.parse(rawManifest);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const file = typeof entry === 'string' ? entry : entry?.file;
          if (typeof file === 'string' && safeFlightName.test(file)) {
            if (typeof entry === 'object' && entry?.unlisted === true) {
              unlistedFiles.add(file);
              unlistedStems.add(normalizeStem(file));
            } else if (!manifestOrder.has(file)) {
              manifestOrder.set(file, orderIdx++);
            }
            if (typeof entry === 'object' && typeof entry?.label === 'string' && entry.label.trim()) {
              manifestLabels.set(file, entry.label.trim());
            }
          }
        }
      }
    } catch {
      /* optional manifest */
    }
  }
  return { manifestOrder, manifestLabels, unlistedFiles, unlistedStems };
}

function getAllowedHosts(loopbackHost) {
  const allowed = new Set([loopbackHost]);
  const extra = process.env.SOUNDFLIGHT_ALLOWED_HOSTS || '';
  for (const h of extra.split(',')) {
    const trimmed = h.trim().toLowerCase();
    if (trimmed) allowed.add(trimmed);
  }
  return allowed;
}

// Tests can pass an ephemeral port (0) and a stand-in for speech and planning models.
export function serve(port = 0, ai = planner, hue = createHueController()) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid loopback port');
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0],
      file = resolve(root, path === '/' ? 'index.html' : path.slice(1)),
      loopbackHost = '127.0.0.1:' + server.address().port,
      reqHost = String(req.headers.host || '').toLowerCase(),
      allowedHosts = getAllowedHosts(loopbackHost);
    if (!allowedHosts.has(reqHost) || !file.startsWith(root)) return res.writeHead(403).end();
    const host = reqHost;
    if (req.method === 'GET' && path === '/api/local-flights') {
      const dirs = getFlightDirs();
      if (!dirs.length) {
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ flights: [] }));
      }
      const videoMap = await listStageVideoMap();
      const { manifestOrder, manifestLabels, unlistedFiles } = await readManifestEntries(dirs);
      const seen = new Map();
      for (const dir of dirs) {
        try {
          const entries = await readdir(dir);
          for (const name of entries.sort()) {
            if (!safeFlightName.test(name) || unlistedFiles.has(name) || seen.has(name)) continue;
            try {
              const target = resolve(dir, name);
              if (!target.startsWith(dir + '/')) continue;
              const st = await stat(target);
              if (!st.isFile()) continue;
              const norm = normalizeStem(name);
              const vid = videoMap.exact.get(norm) || videoMap.base.get(norm) || null;
              seen.set(name, {
                id: norm,
                file: name,
                label: manifestLabels.get(name) || formatFlightLabel(name),
                size: st.size,
                mtimeMs: st.mtimeMs,
                url: '/api/local-flight?file=' + encodeURIComponent(name),
                videoUrl: vid ? vid.url : null,
                videoName: vid ? vid.name : null,
              });
            } catch {
              /* ignore unreadable / broken symlink */
            }
          }
        } catch {
          /* ignore unreadable dir */
        }
      }
      const flights = [...seen.values()].sort((a, b) => {
        const oa = manifestOrder.has(a.file) ? manifestOrder.get(a.file) : Number.MAX_SAFE_INTEGER;
        const ob = manifestOrder.has(b.file) ? manifestOrder.get(b.file) : Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        return a.label.localeCompare(b.label);
      });
      return res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ flights }));
    }
    if (req.method === 'GET' && path === '/api/local-flight-meta') {
      const dirs = getFlightDirs();
      const q = new URL(req.url, 'http://' + host).searchParams;
      let name = (q.get('file') || '').trim();
      if (name && !/\.flight$/i.test(name)) name += '.flight';
      if (!dirs.length || !safeFlightName.test(name)) return res.writeHead(404).end();
      const videoMap = await listStageVideoMap();
      const { manifestLabels, unlistedFiles } = await readManifestEntries(dirs);
      for (const dir of dirs) {
        const target = resolve(dir, name);
        if (!target.startsWith(dir + '/')) continue;
        try {
          const st = await stat(target);
          if (!st.isFile()) continue;
          const norm = normalizeStem(name);
          const vid = videoMap.exact.get(norm) || videoMap.base.get(norm) || null;
          return res
            .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(
              JSON.stringify({
                id: norm,
                file: name,
                label: manifestLabels.get(name) || formatFlightLabel(name),
                size: st.size,
                mtimeMs: st.mtimeMs,
                unlisted: unlistedFiles.has(name),
                url: '/api/local-flight?file=' + encodeURIComponent(name),
                videoUrl: vid ? vid.url : null,
                videoName: vid ? vid.name : null,
              }),
            );
        } catch {
          /* try next dir */
        }
      }
      return res.writeHead(404).end();
    }
    if (['GET', 'HEAD'].includes(req.method) && path === '/api/local-flight') {
      const dirs = getFlightDirs();
      const q = new URL(req.url, 'http://' + host).searchParams;
      const name = q.get('file') || '';
      if (!dirs.length || !safeFlightName.test(name)) return res.writeHead(404).end();
      for (const dir of dirs) {
        const target = resolve(dir, name);
        if (!target.startsWith(dir + '/')) continue;
        try {
          const st = await stat(target);
          if (!st.isFile()) continue;
          res.writeHead(200, {
            'Content-Length': st.size,
            'Content-Type': 'application/octet-stream',
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') return res.end();
          return createReadStream(target).pipe(res);
        } catch {
          /* try next dir */
        }
      }
      return res.writeHead(404).end();
    }
    if (req.method === 'GET' && path === '/api/stage-videos') {
      const videoDir = process.env.SOUNDFLIGHT_VIDEO_DIR ? resolve(process.env.SOUNDFLIGHT_VIDEO_DIR) : null;
      if (!videoDir) {
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ videos: [] }));
      }
      try {
        const { unlistedStems } = await readManifestEntries(getFlightDirs());
        const entries = await readdir(videoDir);
        const videos = [];
        for (const name of entries.sort()) {
          if (!safeVideoName.test(name)) continue;
          const norm = normalizeStem(name);
          if (unlistedStems.has(norm) || unlistedStems.has(norm.replace(/-full$/, ''))) continue;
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
      const origin = String(req.headers.origin || '').toLowerCase();
      const validOrigins = new Set(['http://' + host, 'https://' + host]);
      if (!validOrigins.has(origin)) return res.writeHead(403).end();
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
