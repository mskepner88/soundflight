// Chromium only, on a synthetic origin. Test the actual export dialog and
// capture its result in memory before any link can initiate a download.
import { isolated } from './isolated.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
await isolated('chromium', async (page) => {
  const origin = 'https://' + randomUUID() + '.invalid';
  const assets = new Map();
  for (const path of ['/', '/vendor/']) {
    const dir = new URL('../public' + path, import.meta.url);
    for (const f of readdirSync(dir))
      if (/\.(html|js|css)$/.test(f)) assets.set(path + f, readFileSync(new URL(f, dir)));
  }
  await page.route(origin + '/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (!assets.has(path)) return route.abort();
    return route.fulfill({
      body: assets.get(path),
      contentType: path.endsWith('.html')
        ? 'text/html'
        : path.endsWith('.js')
          ? 'text/javascript'
          : 'text/css',
    });
  });
  await page.addInitScript(() => {
    window.audioAttempts = 0;
    const block = () => {
      audioAttempts++;
      throw Error('Real-time audio disabled');
    };
    window.AudioContext = window.webkitAudioContext = class {
      constructor() {
        block();
      }
    };
    HTMLMediaElement.prototype.play = block;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob.type === 'audio/wav') window.wav = blob;
      return create(blob);
    };
    HTMLAnchorElement.prototype.click = function () {
      window.captured = this.download;
    };
  });
  page.setDefaultTimeout(12000);
  // The split layout hides the save status on narrower windows, so read its text rather than its visibility.
  const status = (text) =>
    page.waitForFunction((t) => document.getElementById('saved').textContent === t, text);
  await page.goto(origin + '/index.html');
  await status('Local demo');
  page.on('dialog', (d) => d.accept());
  await page.evaluate(async () => {
    const { fresh, section } = await import('/song.js');
    const { pack } = await import('/storage.js');
    const { encodeAudioBufferToWav } = await import('/encode.js');
    const s = fresh();
    s.bpm = 120;
    s.sections = [section('Import', 1)];
    const t = {
      id: crypto.randomUUID(),
      audio: true,
      name: 'Ticks',
      file: 'ticks.wav',
      gain: 0.8,
      start: 0,
      offset: 0,
      duration: 1,
      length: 1,
      muted: false,
      solo: true,
    };
    s.tracks.push(t);
    const buffer = new AudioBuffer({ length: 44100, sampleRate: 44100, numberOfChannels: 2 });
    buffer.getChannelData(0)[22050] = 0.3;
    const blob = new Blob([encodeAudioBufferToWav(buffer)], { type: 'audio/wav' });
    const transfer = new DataTransfer();
    transfer.items.add(new File([pack(s, new Map([[t.id, { blob }]]))], 'lab.flight'));
    const input = document.querySelector('#project-file');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  });
  await status('Saved locally');
  assert.deepEqual(await page.evaluate(async () => (await indexedDB.databases()).map((x) => x.name)), [
    'soundflight-voice-v1',
  ]);
  for (const [rate, tail, mode] of [
    [44100, 2, 'raw'],
    [44100, 2, 'align'],
    [48000, 16, 'align'],
  ]) {
    await page.evaluate(() => {
      window.wav = window.captured = null;
    });
    await page.click('#export');
    await page.selectOption('#wav-rate', String(rate));
    await page.selectOption('#wav-tail', String(tail));
    await page.selectOption('#wav-mode', mode);
    await page.click('[data-export=wav]');
    await page.waitForFunction(() => window.captured && window.wav);
    const result = await page.evaluate(async () => {
      const f = await wav.arrayBuffer();
      const pcm = new Int16Array(f, 44);
      let k = 0;
      for (let i = 0; i < pcm.length; i += 2) if (Math.abs(pcm[i]) > Math.abs(pcm[k])) k = i;
      return {
        rate: new DataView(f).getUint32(24, true),
        frames: pcm.length / 2,
        peak: k / 2,
        audioAttempts,
      };
    });
    console.log(mode, result);
    assert.equal(result.rate, rate);
    assert.equal(result.frames, rate * (tail + 2));
    assert.equal(result.audioAttempts, 0);
    if (mode === 'align') assert.equal(result.peak, rate / 2);
  }
});
