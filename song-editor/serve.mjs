// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const three = resolve(require.resolve('three'), '..');
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve } from 'node:path';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
export function serve(port = 0) {
  if (port !== 0) throw Error('Use an ephemeral review port');
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0],
      file = resolve(root, path === '/' ? 'index.html' : path.slice(1));
    if (
      req.headers.host !== '127.0.0.1:' + server.address().port ||
      !file.startsWith(root) ||
      !['GET', 'HEAD'].includes(req.method)
    )
      return res.writeHead(403).end();
    try {
      const vendor = ['/vendor/three.module.js', '/vendor/three.core.js'].includes(path);
      const data = await readFile(vendor ? resolve(three, path.slice(8)) : file);
      res
        .writeHead(200, {
          'Content-Type': (mime[extname(file)] || 'text/plain') + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src blob:; frame-ancestors 'none'; form-action 'none'",
        })
        .end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  return server.listen(port, '127.0.0.1');
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = serve();
  server.on('listening', () => console.log(`Soundflight Song Editor http://127.0.0.1:${server.address().port}/`));
}
