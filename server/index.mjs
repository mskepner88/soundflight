// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { WebSocketServer } = require('ws');
import { StudioSession } from './session.mjs';
import { attachClients } from './clients.mjs';
import { fileRoutes, serveProjectFile } from './projectFiles.mjs';
import { listStarterPresets } from './presets.mjs';
import { isTrustedRequest } from './requestGuard.mjs';
import { compose, initialSound } from './composer.mjs';
const HOST = '127.0.0.1';
const PORT = 0; // Always choose an available loopback port for review.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const THREE_BUILD_DIR = path.dirname(require.resolve('three'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const session = new StudioSession();
await compose(session, { transcript: initialSound });
session.state.playing = false;

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const port = server.address().port;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy',
    `default-src 'self'; connect-src 'self' ws://127.0.0.1:${port}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
  if (!isTrustedRequest(req, port)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'This request did not come from the studio.' }));
    return;
  }
  let url;
  try { url = new URL(req.url, 'http://' + req.headers.host); }
  catch { return res.writeHead(400).end(); }

  if (url.pathname === '/api/state' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(session.getSnapshot()));
    return;
  }

  if (fileRoutes.has(url.pathname)) {
    try {
      await serveProjectFile(req, res, url, session);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
    return;
  }

  // Curated Starter Jam Presets (#14)
  if (url.pathname === '/api/presets' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, presets: listStarterPresets() }));
    return;
  }

  if (url.pathname.startsWith('/api/presets/') && req.method === 'POST') {
    const presetId = url.pathname.slice('/api/presets/'.length);
    const result = session.loadPreset(presetId);
    res.writeHead(result.ok ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  if (url.pathname === '/vendor/three.module.js') {
    serveFile(res, path.join(THREE_BUILD_DIR, 'three.module.js'));
    return;
  }
  if (url.pathname === '/vendor/three.core.js') {
    serveFile(res, path.join(THREE_BUILD_DIR, 'three.core.js'));
    return;
  }

  // 4. Static frontend files from /public
  let reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  serveFile(res, fullPath);
});

// WebSocket broadcast hub
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 256 * 1024,
  verifyClient: ({ req }) => isTrustedRequest(req, server.address().port, true),
});

attachClients(wss, session);

server.listen(PORT, HOST, () => console.log(`Soundflight http://${HOST}:${server.address().port}`));

function shutdown() {
  for (const client of wss.clients) client.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
