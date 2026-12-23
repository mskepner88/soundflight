import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import https from 'node:https';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const DEFAULT_CONFIG_PATH = join(homedir(), '.config', 'soundflight', 'hue.json');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPrivateLanIp(host) {
  if (typeof host !== 'string') return false;
  const parts = host.trim().split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127 && b === 0) return true;
  return false;
}

export function findOpenSsl() {
  const candidates = [
    process.env.HUE_OPENSSL,
    '/opt/homebrew/bin/openssl',
    '/usr/local/bin/openssl',
    '/usr/bin/openssl',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return 'openssl';
}

// Philips Hue Entertainment API v2 (HueStream protocol v2.0, RGB 16-bit big-endian).
export function buildHueStreamPacket(areaId, channels, seq = 0) {
  if (typeof areaId !== 'string' || areaId.length !== 36) {
    throw Error('Invalid Hue entertainment area ID.');
  }
  const list = Array.isArray(channels) ? channels.slice(0, 20) : [];
  const buf = Buffer.alloc(52 + list.length * 7);
  buf.write('HueStream', 0, 'ascii');
  buf[9] = 0x02; // major version 2
  buf[10] = 0x00; // minor version 0
  buf[11] = seq & 0xff;
  buf[12] = 0x00;
  buf[13] = 0x00;
  buf[14] = 0x00; // color space: RGB
  buf[15] = 0x00;
  buf.write(areaId, 16, 36, 'ascii');
  let offset = 52;
  for (const ch of list) {
    const id = Math.max(0, Math.min(19, Math.round(Number(ch.id) || 0)));
    const scale = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) return 0;
      const unit = n > 1 ? Math.min(1, n / 255) : Math.min(1, n);
      return Math.round(unit * 65535);
    };
    buf[offset] = id;
    buf.writeUInt16BE(scale(ch.r), offset + 1);
    buf.writeUInt16BE(scale(ch.g), offset + 3);
    buf.writeUInt16BE(scale(ch.b), offset + 5);
    offset += 7;
  }
  return buf;
}

function bridgeRequest(ip, method, path, { headers = {}, body = null, timeout = 5000 } = {}) {
  if (!isPrivateLanIp(ip)) return Promise.reject(Error('Bridge IP must be a private local network address.'));
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const reqHeaders = { ...headers };
    if (payload != null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    // Hue Bridges use a self-signed bridge certificate on the local LAN.
    const req = https.request(
      {
        hostname: ip,
        port: 443,
        path,
        method,
        headers: reqHeaders,
        rejectUnauthorized: false,
        timeout,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode || 0, headers: res.headers, text, json });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(Error('Hue Bridge timed out.'));
    });
    req.on('error', (err) => reject(err));
    if (payload != null) req.write(payload);
    req.end();
  });
}

function parseEntertainmentAreas(clipJson) {
  const rows = Array.isArray(clipJson?.data) ? clipJson.data : [];
  return rows
    .filter((a) => typeof a?.id === 'string' && UUID_RE.test(a.id))
    .map((a) => ({
      id: a.id,
      name: a.metadata?.name || a.name || 'Entertainment Area',
      status: a.status || 'inactive',
      channels: (Array.isArray(a.channels) ? a.channels : [])
        .map((c) => ({
          id: Number(c.channel_id ?? 0),
          x: Number(c.position?.x ?? 0),
          y: Number(c.position?.y ?? 0),
          z: Number(c.position?.z ?? 0),
        }))
        .sort((u, v) => u.x - v.x || u.id - v.id),
    }));
}

export function createHueController({
  configPath = process.env.SOUNDFLIGHT_HUE_CONFIG || DEFAULT_CONFIG_PATH,
  opensslBin = findOpenSsl(),
  request = bridgeRequest,
  fetchDiscovery = null,
} = {}) {
  let cfg = null;
  let loaded = false;
  let areas = [];
  let dtls = null;
  let streamingAreaId = null;
  let seq = 0;
  let lastError = '';
  let testTimer = null;

  async function loadConfig() {
    if (loaded) return cfg;
    loaded = true;
    try {
      const raw = await readFile(configPath, 'utf8');
      cfg = JSON.parse(raw);
    } catch {
      cfg = null;
    }
    return cfg;
  }

  async function saveConfig(next) {
    cfg = next;
    loaded = true;
    await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
    await writeFile(configPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    await chmod(configPath, 0o600).catch(() => {});
  }

  function publicStatus() {
    const paired = Boolean(cfg?.bridgeIp && cfg?.username && cfg?.clientkey && cfg?.applicationId);
    return {
      paired,
      bridgeIp: cfg?.bridgeIp || '',
      bridgeName: cfg?.bridgeName || '',
      bridgeId: cfg?.bridgeId || '',
      selectedAreaId: cfg?.areaId || areas[0]?.id || '',
      areas,
      streaming: Boolean(dtls && !dtls.killed && streamingAreaId),
      streamingAreaId: streamingAreaId || '',
      lastError,
    };
  }

  async function fetchAreas(ip, username) {
    const res = await request(ip, 'GET', '/clip/v2/resource/entertainment_configuration', {
      headers: { 'hue-application-key': username },
    });
    if (res.status < 200 || res.status >= 300) {
      throw Error('Could not read Hue Entertainment Areas (HTTP ' + res.status + ').');
    }
    areas = parseEntertainmentAreas(res.json);
    if (cfg && (!cfg.areaId || !areas.some((a) => a.id === cfg.areaId))) {
      const basement = areas.find((a) => /basement/i.test(a.name));
      cfg.areaId = basement?.id || areas[0]?.id || '';
      await saveConfig(cfg);
    }
    return areas;
  }

  async function discover() {
    await loadConfig();
    const candidates = new Set();
    if (cfg?.bridgeIp && isPrivateLanIp(cfg.bridgeIp)) candidates.add(cfg.bridgeIp);
    try {
      let list;
      if (fetchDiscovery) {
        list = await fetchDiscovery();
      } else {
        const res = await fetch('https://discovery.meethue.com/', { signal: AbortSignal.timeout(4000) });
        list = res.ok ? await res.json() : [];
      }
      if (Array.isArray(list)) {
        for (const item of list) {
          if (isPrivateLanIp(item?.internalipaddress)) candidates.add(item.internalipaddress.trim());
        }
      }
    } catch {
      /* Cloud discovery is optional; manual IP entry still works. */
    }
    const bridges = [];
    for (const ip of candidates) {
      try {
        const info = await request(ip, 'GET', '/api/0/config', { timeout: 3000 });
        if (info.json?.bridgeid) {
          bridges.push({
            ip,
            id: info.json.bridgeid,
            name: info.json.name || 'Hue Bridge',
            model: info.json.modelid || '',
          });
        }
      } catch {
        /* Skip unreachable IP. */
      }
    }
    return { bridges, ...publicStatus() };
  }

  async function pair(bridgeIp) {
    await loadConfig();
    const ip = String(bridgeIp || cfg?.bridgeIp || '').trim();
    if (!isPrivateLanIp(ip)) throw Error('Enter your Hue Bridge local IP (for example 192.168.1.50).');

    const info = await request(ip, 'GET', '/api/0/config', { timeout: 3500 });
    if (!info.json?.bridgeid) throw Error('No Hue Bridge responded at ' + ip + '.');

    const res = await request(ip, 'POST', '/api', {
      body: { devicetype: 'soundflight#mac', generateclientkey: true },
      timeout: 5000,
    });
    const first = Array.isArray(res.json) ? res.json[0] : null;
    if (first?.error) {
      if (first.error.type === 101) {
        return {
          ok: false,
          linkButtonRequired: true,
          bridgeIp: ip,
          message: 'Press the round link button on top of your Hue Bridge, then click Pair Bridge again.',
        };
      }
      throw Error(first.error.description || 'Bridge pairing failed.');
    }
    const username = first?.success?.username;
    const clientkey = first?.success?.clientkey;
    if (!username || !clientkey) throw Error('Bridge did not return an Entertainment client key.');

    const auth = await request(ip, 'GET', '/auth/v1', {
      headers: { 'hue-application-key': username },
      timeout: 4000,
    });
    const applicationId = auth.headers['hue-application-id'] || username;

    const next = {
      bridgeIp: ip,
      bridgeId: info.json.bridgeid,
      bridgeName: info.json.name || 'Hue Bridge',
      username,
      clientkey,
      applicationId,
      areaId: '',
    };
    await saveConfig(next);
    lastError = '';
    await fetchAreas(ip, username);
    return { ok: true, ...publicStatus() };
  }

  async function status() {
    await loadConfig();
    if (cfg?.bridgeIp && cfg?.username && !areas.length) {
      try {
        await fetchAreas(cfg.bridgeIp, cfg.username);
      } catch (err) {
        lastError = err.message;
      }
    }
    return publicStatus();
  }

  async function refreshAreas() {
    await loadConfig();
    if (!cfg?.bridgeIp || !cfg?.username) throw Error('Pair your Hue Bridge first.');
    await fetchAreas(cfg.bridgeIp, cfg.username);
    lastError = '';
    return publicStatus();
  }

  function killDtls() {
    const proc = dtls;
    dtls = null;
    if (proc && !proc.killed) {
      try {
        proc.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
  }

  async function stopStream() {
    if (testTimer) {
      clearInterval(testTimer);
      testTimer = null;
    }
    const prevArea = streamingAreaId;
    streamingAreaId = null;
    killDtls();
    if (prevArea && cfg?.bridgeIp && cfg?.username) {
      try {
        await request(cfg.bridgeIp, 'PUT', '/clip/v2/resource/entertainment_configuration/' + prevArea, {
          headers: { 'hue-application-key': cfg.username },
          body: { action: 'stop' },
          timeout: 3000,
        });
      } catch {
        /* Bridge auto-stops after 10s of silence even if unreachable. */
      }
    }
    return publicStatus();
  }

  async function startStream(requestedAreaId) {
    await loadConfig();
    if (!cfg?.bridgeIp || !cfg?.username || !cfg?.clientkey || !cfg?.applicationId) {
      throw Error('Pair your Hue Bridge first.');
    }
    if (!areas.length) await fetchAreas(cfg.bridgeIp, cfg.username);
    const targetId = requestedAreaId || cfg.areaId || areas[0]?.id;
    const area = areas.find((a) => a.id === targetId);
    if (!area) {
      throw Error('No Hue Entertainment Area found. Create one in the Hue app (Settings > Entertainment areas), then click Refresh.');
    }
    if (cfg.areaId !== area.id) {
      cfg.areaId = area.id;
      await saveConfig(cfg);
    }
    if (dtls && !dtls.killed && streamingAreaId === area.id) {
      return publicStatus();
    }
    await stopStream();

    const startRes = await request(
      cfg.bridgeIp,
      'PUT',
      '/clip/v2/resource/entertainment_configuration/' + area.id,
      {
        headers: { 'hue-application-key': cfg.username },
        body: { action: 'start' },
        timeout: 4000,
      },
    );
    if (startRes.status < 200 || startRes.status >= 300) {
      throw Error('Hue Bridge rejected Entertainment start (HTTP ' + startRes.status + ').');
    }

    const args = [
      's_client',
      '-dtls1_2',
      '-connect',
      cfg.bridgeIp + ':2100',
      '-psk_identity',
      cfg.applicationId,
      '-psk',
      cfg.clientkey,
      '-cipher',
      'PSK-AES128-GCM-SHA256',
      '-quiet',
      '-ign_eof',
    ];
    const child = spawn(opensslBin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    dtls = child;
    streamingAreaId = area.id;
    seq = 0;
    lastError = '';

    let stderrBuf = '';
    child.stderr.on('data', (chunk) => {
      stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-600);
    });
    child.on('error', (err) => {
      lastError = 'DTLS launch failed: ' + err.message;
      if (dtls === child) {
        dtls = null;
        streamingAreaId = null;
      }
    });
    child.on('exit', (code) => {
      if (dtls === child) {
        dtls = null;
        streamingAreaId = null;
        if (code && code !== 0) {
          lastError = 'Hue stream closed: ' + (stderrBuf.trim().split('\n').pop() || 'exit ' + code);
        }
      }
    });
    child.stdin.on('error', () => {
      /* Handled by child exit event. */
    });

    // Wait briefly so DTLS 1.2 PSK handshake completes before first color frame.
    await new Promise((r) => setTimeout(r, 320));
    if (!dtls || dtls !== child || child.exitCode !== null) {
      throw Error(lastError || 'Could not establish Hue Entertainment DTLS stream.');
    }
    return publicStatus();
  }

  function sendFrame(channels) {
    if (!dtls || dtls.killed || !streamingAreaId || !dtls.stdin?.writable) {
      return { ok: false, streaming: false };
    }
    seq = (seq + 1) & 0xff;
    const pkt = buildHueStreamPacket(streamingAreaId, channels, seq);
    try {
      dtls.stdin.write(pkt);
      return { ok: true, seq };
    } catch (err) {
      lastError = err.message;
      return { ok: false, streaming: false, error: err.message };
    }
  }

  async function testWave(requestedAreaId) {
    const wasStreaming = Boolean(dtls && !dtls.killed && streamingAreaId);
    const st = await startStream(requestedAreaId);
    const area = areas.find((a) => a.id === st.streamingAreaId);
    if (!area || !area.channels.length) throw Error('Selected Entertainment Area has no lights.');
    if (testTimer) clearInterval(testTimer);

    const hsvToRgb = (h, s, v) => {
      const i = Math.floor(h * 6);
      const f = h * 6 - i;
      const p = v * (1 - s);
      const q = v * (1 - f * s);
      const t = v * (1 - (1 - f) * s);
      const m = i % 6;
      if (m === 0) return [v, t, p];
      if (m === 1) return [q, v, p];
      if (m === 2) return [p, v, t];
      if (m === 3) return [p, q, v];
      if (m === 4) return [t, p, v];
      return [v, p, q];
    };

    const startAt = Date.now();
    await new Promise((resolve) => {
      testTimer = setInterval(() => {
        const elapsed = (Date.now() - startAt) / 1000;
        if (elapsed >= 2.2) {
          clearInterval(testTimer);
          testTimer = null;
          resolve();
          return;
        }
        const env = Math.sin((elapsed / 2.2) * Math.PI);
        const frame = area.channels.map((ch, idx) => {
          const phase = (elapsed * 0.65 + idx / Math.max(1, area.channels.length)) % 1;
          const [r, g, b] = hsvToRgb(phase, 0.92, 0.25 + 0.72 * env);
          return { id: ch.id, r, g, b };
        });
        sendFrame(frame);
      }, 33);
    });
    if (!wasStreaming) await stopStream();
    return publicStatus();
  }

  async function forget() {
    await stopStream();
    cfg = null;
    areas = [];
    lastError = '';
    await unlink(configPath).catch(() => {});
    return publicStatus();
  }

  return {
    status,
    discover,
    pair,
    refreshAreas,
    startStream,
    stopStream,
    sendFrame,
    testWave,
    forget,
    close: stopStream,
  };
}
