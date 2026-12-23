import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildHueStreamPacket, createHueController, isPrivateLanIp } from '../hue.mjs';
import { applyHitToState, computeLightFrame, createLightState } from '../public/hue-sync.js';
import { serve } from '../serve.mjs';

test('isPrivateLanIp accepts RFC1918 / loopback and rejects public / metadata IPs', () => {
  assert.equal(isPrivateLanIp('192.168.1.50'), true);
  assert.equal(isPrivateLanIp('10.0.0.5'), true);
  assert.equal(isPrivateLanIp('172.16.4.12'), true);
  assert.equal(isPrivateLanIp('127.0.0.1'), true);
  assert.equal(isPrivateLanIp('8.8.8.8'), false);
  assert.equal(isPrivateLanIp('169.254.169.254'), false);
  assert.equal(isPrivateLanIp('172.32.0.1'), false);
  assert.equal(isPrivateLanIp('not-an-ip'), false);
});

test('buildHueStreamPacket encodes HueStream v2.0 16-bit big-endian RGB frames', () => {
  const areaId = '11111111-2222-3333-4444-555555555555';
  const pkt = buildHueStreamPacket(
    areaId,
    [
      { id: 0, r: 1, g: 0.5, b: 0 },
      { id: 2, r: 255, g: 0, b: 255 },
    ],
    42,
  );
  assert.equal(pkt.length, 52 + 14);
  assert.equal(pkt.subarray(0, 9).toString('ascii'), 'HueStream');
  assert.equal(pkt[9], 2);
  assert.equal(pkt[10], 0);
  assert.equal(pkt[11], 42);
  assert.equal(pkt[14], 0);
  assert.equal(pkt.subarray(16, 52).toString('ascii'), areaId);
  assert.equal(pkt[52], 0);
  assert.equal(pkt.readUInt16BE(53), 65535);
  assert.equal(pkt.readUInt16BE(55), 32768);
  assert.equal(pkt.readUInt16BE(57), 0);
  assert.equal(pkt[59], 2);
  assert.equal(pkt.readUInt16BE(60), 65535);
  assert.equal(pkt.readUInt16BE(62), 0);
  assert.equal(pkt.readUInt16BE(64), 65535);
});

test('computeLightFrame responds to stem hits across all modes with bounded RGB', () => {
  const channels = [
    { id: 0, x: -0.9, y: 0, z: 0 },
    { id: 1, x: 0.0, y: 0.5, z: 0 },
    { id: 2, x: 0.9, y: 0, z: 0 },
  ];
  for (const mode of ['edm', 'world', 'chill', 'rave']) {
    const state = createLightState();
    applyHitToState(state, { track: { role: 'drums' }, note: { midi: 36, velocity: 1 } });
    applyHitToState(state, { track: { role: 'vocals' }, note: { midi: 67, velocity: 0.85 } });
    applyHitToState(state, { track: { role: 'bass' }, note: { midi: 40, velocity: 0.9 } });
    const frame = computeLightFrame(channels, state, {
      dt: 0.033,
      playing: true,
      metrics: { rms: 0.35, bass: 0.6 },
      bpm: 128,
      worldKey: 'Cloud Palace',
      mode,
      brightness: 0.8,
      reactivity: 1.1,
    });
    assert.equal(frame.length, 3);
    for (const ch of frame) {
      assert.ok(Number.isFinite(ch.r) && ch.r >= 0 && ch.r <= 0.8001);
      assert.ok(Number.isFinite(ch.g) && ch.g >= 0 && ch.g <= 0.8001);
      assert.ok(Number.isFinite(ch.b) && ch.b >= 0 && ch.b <= 0.8001);
    }
    assert.ok(frame.some((ch) => ch.r + ch.g + ch.b > 0.2), `Expected bright output in mode ${mode}`);
  }
});

test('chill mode applies smooth temporal slew instead of abrupt jumps', () => {
  const channels = [{ id: 0, x: 0, y: 0, z: 0 }];
  const state = createLightState();
  const quiet = computeLightFrame(channels, state, {
    dt: 0.033,
    playing: true,
    metrics: { rms: 0.02, bass: 0.02 },
    mode: 'chill',
    brightness: 0.8,
    reactivity: 0.7,
  })[0];
  applyHitToState(state, { track: { role: 'drums' }, note: { midi: 36, velocity: 1 } });
  const afterKick = computeLightFrame(channels, state, {
    dt: 0.033,
    playing: true,
    metrics: { rms: 0.8, bass: 0.9 },
    mode: 'chill',
    brightness: 0.8,
    reactivity: 0.7,
  })[0];
  // Smooth attack: single 33ms frame should glide gently, not jump >0.18 in any RGB channel
  assert.ok(Math.abs(afterKick.r - quiet.r) < 0.18);
  assert.ok(Math.abs(afterKick.g - quiet.g) < 0.18);
  assert.ok(Math.abs(afterKick.b - quiet.b) < 0.18);
});

test('createHueController pairs with mock bridge, hides secrets, and writes 0600 config', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'soundflight-hue-'));
  const cfgPath = join(dir, 'hue.json');
  const areaUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  try {
    let linkPressed = false;
    const mockReq = async (ip, method, path) => {
      if (method === 'GET' && path === '/api/0/config') {
        return { status: 200, headers: {}, json: { bridgeid: '001788FFFE000001', name: 'Test Bridge', modelid: 'BSB002' } };
      }
      if (method === 'POST' && path === '/api') {
        if (!linkPressed) return { status: 200, headers: {}, json: [{ error: { type: 101, description: 'link button not pressed' } }] };
        return { status: 200, headers: {}, json: [{ success: { username: 'secret-user-key', clientkey: '0123456789ABCDEF0123456789ABCDEF' } }] };
      }
      if (method === 'GET' && path === '/auth/v1') {
        return { status: 200, headers: { 'hue-application-id': '99999999-8888-7777-6666-555555555555' }, json: null };
      }
      if (method === 'GET' && path === '/clip/v2/resource/entertainment_configuration') {
        return {
          status: 200,
          headers: {},
          json: {
            data: [
              {
                id: areaUuid,
                metadata: { name: 'Basement' },
                status: 'inactive',
                channels: [
                  { channel_id: 0, position: { x: -0.6, y: 0.2, z: 0 } },
                  { channel_id: 1, position: { x: 0.6, y: 0.2, z: 0 } },
                ],
              },
            ],
          },
        };
      }
      throw Error('Unexpected mock call: ' + method + ' ' + path);
    };

    const hue = createHueController({ configPath: cfgPath, request: mockReq });
    const first = await hue.pair('192.168.1.50');
    assert.equal(first.ok, false);
    assert.equal(first.linkButtonRequired, true);

    linkPressed = true;
    const paired = await hue.pair('192.168.1.50');
    assert.equal(paired.ok, true);
    assert.equal(paired.paired, true);
    assert.equal(paired.selectedAreaId, areaUuid);
    assert.equal(paired.areas[0].name, 'Basement');
    assert.equal('username' in paired, false);
    assert.equal('clientkey' in paired, false);

    const st = await stat(cfgPath);
    assert.equal(st.mode & 0o777, 0o600);

    // Verify HTTP route strips secrets and enforces Origin CSRF check
    const srv = serve(0, { warm() {}, stop() {} }, hue);
    await new Promise((r) => srv.on('listening', r));
    const port = srv.address().port;
    const statusRes = await fetch(`http://127.0.0.1:${port}/api/hue/status`);
    assert.equal(statusRes.status, 200);
    const body = await statusRes.json();
    assert.equal(body.paired, true);
    assert.equal('clientkey' in body, false);

    const badOrigin = await fetch(`http://127.0.0.1:${port}/api/hue/stop`, {
      method: 'POST',
      headers: { Origin: 'http://evil.example' },
    });
    assert.equal(badOrigin.status, 403);
    srv.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
