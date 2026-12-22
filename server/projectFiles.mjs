// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { exportSessionToMidi } from './midiExport.mjs';

export const fileRoutes = new Set(['/api/export/midi', '/api/session/export', '/api/session/import']);

// The caller has checked the loopback host and Origin. A navigation cannot
// produce a download. This header is a UI convention, not authentication.
export async function serveProjectFile(req, res, url, session) {
  if (req.method !== 'POST') return res.writeHead(405).end();
  if (url.pathname !== '/api/session/import' && req.headers['x-soundflight-export'] !== 'menu')
    return res.writeHead(403).end();

  // Export Standard MIDI File (.mid) (#11)
  if (url.pathname === '/api/export/midi') {
    const loops = Number(url.searchParams.get('loops') || 1);
    if (!Number.isInteger(loops) || loops < 1 || loops > 8) return res.writeHead(400).end();
    const midiBuf = exportSessionToMidi(session.state, { loops });
    const slug = `${session.state.session}-${session.state.style}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    res.writeHead(200, {
      'Content-Type': 'audio/midi',
      'Content-Disposition': `attachment; filename="helium-${slug || 'jam'}.mid"`,
      'Content-Length': String(midiBuf.length),
    });
    res.end(midiBuf);
    return;
  }

  // Portable .helium.json session export & import (#14)
  if (url.pathname === '/api/session/export') {
    const project = session.exportProjectJson();
    const body = JSON.stringify(project, null, 2);
    const slug = `${session.state.session}-${session.state.style}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug || 'studio'}.helium.json"`,
    });
    res.end(body);
    return;
  }

  if (url.pathname === '/api/session/import') {
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of req) {
        if ((bytes += chunk.length) > 4 * 1024 * 1024) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: false, error: 'Project exceeds 4 MiB.' }));
        }
        chunks.push(chunk);
      }
      const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
      const payload = JSON.parse(body || '{}');
      const result = session.importProjectJson(payload);
      res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid project data.' }));
    }
    return;
  }
}
