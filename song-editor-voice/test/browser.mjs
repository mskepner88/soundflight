import assert from 'node:assert/strict';
import { checkLayouts } from './layout.mjs';
import { once } from 'node:events';
import { serve } from '../serve.mjs';
import { encodeAudioBufferToWav } from '../public/encode.js';
import { fresh, section } from '../public/song.js';
import { pack } from '../public/storage.js';

// The local test runtime is already installed. No package manager or installer is invoked here.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
const cached = homedir() + '/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_PATH || (existsSync(cached) ? cached : 'playwright')
);
const server = serve(0);
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    channel: 'chromium',
    args: [
      '--disable-background-networking',
      '--mute-audio',
      '--disable-component-update',
      '--disable-extensions',
    ],
  });
  const p = await browser.newPage({
    viewport: { width: 1360, height: 880 },
    acceptDownloads: false,
    serviceWorkers: 'block',
  });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on('pageerror', (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  p.on('console', (m) => {
    if (m.type() === 'error') {
      console.log(m.text().slice(0, 250));
      errors.push(m.text());
    }
  });
  p.on('dialog', (d) => d.accept());
  await p.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(url + '/')
      ? r.continue()
      : r.abort(),
  );
  await p.addInitScript(() => {
    window.qa = { starts: [], hits: [], contexts: 0, files: {}, peak: 0 };
    const real = AudioContext;
    window.AudioContext = class Silent extends real {
      constructor() {
        super({ sinkId: { type: 'none' } });
        qa.contexts++;
      }
    };
    // In addition to the silent sink and browser mute, gate the destination with zero gain.
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest === this.context.destination && this.context instanceof real) {
        const silent = this.context.createGain();
        silent.gain.value = 0;
        connect.call(silent, dest);
        return connect.call(this, silent, ...args);
      }
      return connect.call(this, dest, ...args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.context instanceof real) qa.starts.push(args);
      return start.apply(this, args);
    };
    const meter = AnalyserNode.prototype.getByteFrequencyData;
    AnalyserNode.prototype.getByteFrequencyData = function (data) {
      meter.call(this, data);
      qa.peak = Math.max(qa.peak, ...data);
    };
    const objectURL = URL.createObjectURL.bind(URL);
    const blobs = new Map();
    URL.createObjectURL = (blob) => {
      const link = objectURL(blob);
      blobs.set(link, blob);
      return link;
    };
    HTMLAnchorElement.prototype.click = function () {
      qa.files[this.download.split('.').at(-1)] = blobs.get(this.href);
    };
  });
  const click = (id) => p.locator('#' + id).click();
  const set = async (id, value) => {
    const l = p.locator('#' + id);
    await l.fill(String(value));
    await l.press('Tab');
  };
  const ready = async () => {
    await p.waitForSelector('#head');
    await p.waitForSelector('#busy', { state: 'hidden' });
  };
  const saved = async () => {
    await p.waitForFunction(() => document.getElementById('saved').textContent === 'Saved locally');
  };
  const upload = async (id, files) => {
    await p.setInputFiles('#' + id, files);
    await ready();
    await saved();
  };
  const data = () =>
    p.evaluate(async () => {
      const { database, unpack } = await import('/storage.js');
      const db = await database();
      const { song } = await unpack(await db.read());
      return song;
    });
  const exportFile = async (kind) => {
    await p.evaluate((k) => delete qa.files[k], kind);
    await click('export');
    await p.click('[data-export=' + kind + ']');
    await p.waitForFunction((k) => qa.files[k]?.size > 0, kind, { timeout: 60000 });
  };
  await p.goto(url);
  await ready();
  assert.equal(await p.evaluate(() => qa.contexts), 0);
  assert.equal(await p.innerText('#duration'), '2:00.0');
  await checkLayouts(p, ready);
  await exportFile('wav');
  const demo = await p.evaluate(async () => {
    const bytes = await qa.files.wav.arrayBuffer(),
      view = new DataView(bytes);
    const region = (s) => {
      let peak = 0;
      for (let i = s * 44100; i < (s + 0.5) * 44100; i++)
        peak = Math.max(peak, Math.abs(view.getInt16(44 + 4 * i, true)));
      return peak;
    };
    return {
      seconds: (bytes.byteLength - 44) / 176400,
      rate: view.getUint32(24, true),
      peaks: [region(0), region(59), region(118)],
    };
  });
  assert.equal(demo.seconds, 122);
  assert.equal(demo.rate, 44100);
  assert.ok(demo.peaks.every((x) => x > 100));
  console.log('Full demo WAV, early/middle/late PCM peaks', demo);
  await click('duplicate');
  await set('section-name', 'Independent');
  await saved();
  const key = p.locator('.note[data-index="0"]');
  await key.click();
  await p.selectOption('#pitch', '73');
  await set('length', 1);
  await set('velocity', 34);
  await saved();
  let song = await data();
  const id = song.tracks[0].id;
  assert.equal(song.sections[0].parts[id][0].midi, 50);
  assert.deepEqual(song.sections[1].parts[id][0], { at: 0, midi: 73, len: 1, v: 0.34 });
  await click('previous');
  await click('undo');
  await click('redo');
  await saved();
  assert.equal((await data()).sections[0].name, 'Independent');
  await click('add-section');
  await set('bars', 2);
  const cell = p.locator('.keyrow').filter({ hasText: /^C4$/ }).locator('.steps');
  await cell.click({ position: { x: 4, y: 8 } });
  await saved();
  const newNote = p.locator('.note').first();
  await newNote.scrollIntoViewIfNeeded();
  const box = await newNote.boundingBox();
  await p.mouse.move(box.x + 4, box.y + 6);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width + 5, box.y - 12, { steps: 4 });
  await p.mouse.up();
  await saved();
  let added = (await data()).sections[1].parts[id][0];
  assert.equal(added.midi, 61);
  assert.equal(added.at, 1);
  await click('delete-note');
  await saved();
  assert.equal((await data()).sections[1].parts[id].length, 0);
  await click('add-instrument');
  await p.selectOption('#patch', 'warm_pad');
  await set('track-name', 'Pad test');
  await saved();
  assert.equal((await data()).tracks.at(-1).inst, 'warm_pad');
  await click('delete-track');
  await saved();
  console.log('Section independence, move, undo/redo, draw, drag, delete, patch passed');
  // Use a completely separate two-section fixture. One note per section, different pitch.
  const tiny = fresh();
  tiny.title = 'Boundary';
  tiny.bpm = 120;
  tiny.sections[0].bars = 1;
  tiny.sections.push(section('Finish', 1));
  tiny.tracks = tiny.tracks.slice(0, 1);
  tiny.sections.forEach(
    (s, i) => (s.parts[tiny.tracks[0].id] = [{ at: 0, len: 1, midi: 60 + 7 * i, v: 0.6 }]),
  );
  await upload('project-file', {
    name: 'Boundary.flight',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(await pack(tiny, new Map()).arrayBuffer()),
  });
  // Artificial mono file with a new frequency each second, longer than the arrangement.
  const fixture = (name, seconds) => {
    const sampleRate = 16000,
      length = seconds * sampleRate;
    const pcm = Float32Array.from(
      { length },
      (_, i) => 0.23 * Math.sin((2 * Math.PI * (200 + 100 * Math.floor(i / sampleRate)) * i) / sampleRate),
    );
    return {
      name,
      mimeType: 'audio/wav',
      buffer: Buffer.from(
        encodeAudioBufferToWav({ numberOfChannels: 1, length, sampleRate, getChannelData: () => pcm }),
      ),
    };
  };
  await upload('audio-files', [fixture('Voice.wav', 6), fixture('Texture.wav', 1)]);
  await set('start', 0.25);
  await set('offset', 0.5);
  await set('clip-length', 5);
  await saved();
  await p.click('[aria-label="Mute Texture"]');
  await saved();
  await p.fill('#world', 'A neon city at night');
  await p.press('#world', 'Enter');
  await saved();
  await click('extend');
  await saved();
  assert.equal((await data()).sections.length, 3);
  await click('undo');
  await saved();
  const persisted = await data();
  await p.reload();
  await ready();
  assert.ok(await p.isVisible('#scene'));
  assert.match(await p.innerText('#land'), /City/);
  assert.equal(await p.innerText('#duration'), '0:05.2');
  assert.deepEqual(await data(), persisted);
  assert.equal(await p.evaluate(() => qa.contexts), 0);
  await click('save');
  await click('new');
  const copy = await p.evaluate(async () => Array.from(new Uint8Array(await qa.files.flight.arrayBuffer())));
  await upload('project-file', {
    name: 'copy.flight',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(copy),
  });
  assert.deepEqual(await data(), persisted);
  console.log('Two independent WAVs, trims, mute, IndexedDB reload and portable reopen passed');
  await p.evaluate(async () => {
    const { Flight } = await import('/flight.js');
    const note = Flight.prototype.note;
    Flight.prototype.note = function (e) {
      qa.hits.push({ at: e.at, midi: e.note.midi, role: e.track.role });
      return note.call(this, e);
    };
  });
  await click('expand');
  await click('play');
  await p.waitForFunction(() => qa.hits.some((e) => e.role === 'harmony' && e.midi === 67));
  await click('play');
  const stats = await p.evaluate(() => ({ hits: qa.hits, starts: qa.starts, peak: qa.peak }));
  const synth = stats.hits.filter((e) => e.role === 'harmony');
  assert.equal(synth.length, 2);
  assert.ok(Math.abs(synth[1].at - synth[0].at - 2) < 0.0001);
  assert.ok(stats.hits.some((e) => e.role === 'vocals'));
  assert.ok(stats.peak > 0);
  assert.equal(stats.starts.filter((a) => a[2] === 5).length, 1);
  const paused = await p.innerText('#clock');
  await p.waitForTimeout(250);
  assert.equal(await p.innerText('#clock'), paused);
  await click('expand');
  const ruler = await p.locator('#ruler').boundingBox();
  await p.mouse.click(ruler.x + ruler.width * 0.6, ruler.y + 8);
  await click('play');
  await p.waitForTimeout(400);
  const offset = await p.evaluate(() => qa.starts.at(-1)[1]);
  assert.ok(Math.abs(offset - 3.4) < 0.025);
  await p.waitForFunction(() => document.querySelector('#play').ariaLabel === 'Play');
  assert.equal(await p.innerText('#now'), 'End');
  await click('stop');
  await p.waitForFunction(() => document.querySelector('#clock').textContent === '0:00.0');
  console.log(
    'Silent transport, cross-section event times, measured audio pulses, pause, seek, natural end, rewind passed',
  );
  await exportFile('wav');
  await exportFile('zip');
  await exportFile('mid');
  const result = await p.evaluate(async () => {
    const view = new DataView(await qa.files.zip.arrayBuffer());
    let i = 0;
    const entries = [];
    while (view.getUint32(i, true) === 0x04034b50) {
      const len = view.getUint32(i + 18, true),
        nameLen = view.getUint16(i + 26, true);
      const name = new TextDecoder().decode(new Uint8Array(view.buffer, i + 30, nameLen));
      i += 30 + nameLen;
      const freq = (t) => {
        let crossings = 0;
        for (let k = 0; k < 4410; k++) {
          const off = i + 44 + (Math.round(t * 44100) + k) * 4;
          if (view.getInt16(off, true) <= 0 && view.getInt16(off + 4, true) > 0) crossings++;
        }
        return crossings * 10;
      };
      entries.push({
        name,
        length: (len - 44) / 176400,
        frequencies: [freq(0.05), freq(0.4), freq(2.4), freq(4.4), freq(5.6)],
      });
      i += len;
    }
    return {
      entries,
      seconds: (qa.files.wav.size - 44) / 176400,
      midi: new TextDecoder().decode(await qa.files.mid.arrayBuffer()).includes('Finish'),
    };
  });
  console.log('Browser exports', JSON.stringify(result));
  assert.equal(result.entries.length, 2);
  assert.ok(result.midi && result.seconds === 7.25 && result.entries.every((e) => e.length === 7.25));
  assert.ok(result.entries[1].frequencies.every((f, i) => Math.abs(f - [0, 200, 400, 600, 0][i]) <= 10));
  assert.deepEqual(errors, []);
  console.log('All browser checks passed');
} finally {
  await browser?.close();
  server.close();
}
