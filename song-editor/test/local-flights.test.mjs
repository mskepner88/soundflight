import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../serve.mjs';

test('/api/local-flights returns empty list when SOUNDFLIGHT_FLIGHTS_DIR is unset', async () => {
  const prevFlights = process.env.SOUNDFLIGHT_FLIGHTS_DIR;
  const prevVideos = process.env.SOUNDFLIGHT_VIDEO_DIR;
  delete process.env.SOUNDFLIGHT_FLIGHTS_DIR;
  delete process.env.SOUNDFLIGHT_VIDEO_DIR;
  const srv = serve(0, { warm() {}, stop() {} });
  await new Promise((r) => srv.on('listening', r));
  try {
    const port = srv.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/local-flights`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data, { flights: [] });
  } finally {
    srv.close();
    if (prevFlights !== undefined) process.env.SOUNDFLIGHT_FLIGHTS_DIR = prevFlights;
    if (prevVideos !== undefined) process.env.SOUNDFLIGHT_VIDEO_DIR = prevVideos;
  }
});

test('/api/local-flights lists .flight files, pairs matching videos, respects manifest order, and blocks traversal', async () => {
  const flightsDir = await mkdtemp(join(tmpdir(), 'soundflight-flights-'));
  const videosDir = await mkdtemp(join(tmpdir(), 'soundflight-videos-'));
  const prevFlights = process.env.SOUNDFLIGHT_FLIGHTS_DIR;
  const prevVideos = process.env.SOUNDFLIGHT_VIDEO_DIR;
  process.env.SOUNDFLIGHT_FLIGHTS_DIR = flightsDir;
  process.env.SOUNDFLIGHT_VIDEO_DIR = videosDir;

  await writeFile(join(flightsDir, 'demo-alpha.flight'), 'ALPHA-BYTES');
  await writeFile(join(flightsDir, 'demo-beta.flight'), 'BETA-BYTES');
  await writeFile(join(flightsDir, 'ignored.txt'), 'not a flight');
  await writeFile(
    join(flightsDir, 'flights.json'),
    JSON.stringify([{ file: 'demo-beta.flight', label: 'Beta Anthem' }]),
  );
  await writeFile(join(videosDir, 'demo_beta_full.mp4'), 'FAKE-MP4');

  const srv = serve(0, { warm() {}, stop() {} });
  await new Promise((r) => srv.on('listening', r));
  try {
    const port = srv.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/local-flights`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.flights.length, 2);
    assert.equal(data.flights[0].file, 'demo-beta.flight');
    assert.equal(data.flights[0].label, 'Beta Anthem');
    assert.equal(data.flights[0].videoUrl, '/api/stage-video?file=demo_beta_full.mp4');
    assert.equal(data.flights[1].file, 'demo-alpha.flight');
    assert.equal(data.flights[1].label, 'Demo Alpha');
    assert.equal(data.flights[1].videoUrl, null);

    // Download valid flight
    const dl = await fetch(`http://127.0.0.1:${port}${data.flights[0].url}`);
    assert.equal(dl.status, 200);
    assert.equal(await dl.text(), 'BETA-BYTES');

    // Reject traversal / invalid extensions
    const bad1 = await fetch(`http://127.0.0.1:${port}/api/local-flight?file=../package.json`);
    assert.equal(bad1.status, 404);
    const bad2 = await fetch(`http://127.0.0.1:${port}/api/local-flight?file=ignored.txt`);
    assert.equal(bad2.status, 404);
  } finally {
    srv.close();
    if (prevFlights !== undefined) process.env.SOUNDFLIGHT_FLIGHTS_DIR = prevFlights;
    else delete process.env.SOUNDFLIGHT_FLIGHTS_DIR;
    if (prevVideos !== undefined) process.env.SOUNDFLIGHT_VIDEO_DIR = prevVideos;
    else delete process.env.SOUNDFLIGHT_VIDEO_DIR;
    await rm(flightsDir, { recursive: true, force: true });
    await rm(videosDir, { recursive: true, force: true });
  }
});
