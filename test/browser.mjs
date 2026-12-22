// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
// Uses an already-installed Playwright. Run with PLAYWRIGHT_PATH set to its index.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = spawn(process.execPath, ['server/index.mjs', '--ephemeral'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  browser = await chromium.launch({
    channel: 'chromium',
    args: ['--mute-audio', '--disable-background-networking', '--disable-component-update', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const page = await browser.newPage({ acceptDownloads: false, viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200));
  });
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(url + '/')
      ? route.continue()
      : route.abort(),
  );
  await page.addInitScript(() => {
    window.qa = { events: [], samples: [], starts: [], frames: [] };
    window.addEventListener('soundflight-note', (e) => qa.events.push(e.detail));
    const measure = () => {
      qa.frames.push(performance.now());
      requestAnimationFrame(measure);
    };
    requestAnimationFrame(measure);
    const sample = AnalyserNode.prototype.getByteTimeDomainData;
    AnalyserNode.prototype.getByteTimeDomainData = function (data) {
      sample.call(this, data);
      qa.samples.push(Math.max(...data) - Math.min(...data));
    };
    for (const type of [OscillatorNode, AudioBufferSourceNode]) {
      const start = type.prototype.start;
      type.prototype.start = function (...args) {
        qa.starts.push(args[0]);
        return start.apply(this, args);
      };
    }
  });
  const click = (selector) => page.locator(selector).first().click();
  const wait = (ms) => page.waitForTimeout(ms);
  const state = () => page.evaluate(async () => await (await fetch('/api/state')).json());
  const reset = () =>
    page.evaluate(() => {
      qa.events = [];
      qa.frames = [];
      qa.samples = [];
    });
  const read = () => page.evaluate(() => qa);
  const submit = async (target, value) => {
    await page.fill('#' + target + '-input', value);
    await page.press('#' + target + '-input', 'Enter');
  };
  await page.goto(url);
  // Only the disposable studio instance. No speech service or tool endpoint.
  for (const path of ['/api/voice-audio', '/mcp']) {
    const reply = await page.request.post(url + path, { headers: { Origin: url } });
    assert.equal(reply.status(), 405);
  }
  const denied = await page.request.get(url + '/api/state', { headers: { Origin: 'null' } });
  assert.equal(denied.status(), 403);
  await page.waitForSelector('#flight-play:enabled');
  await wait(450);
  assert.equal((await read()).events.length, 0);
  await click('#flight-play');
  await wait(1050);
  await reset();
  // A full 4-bar loop, two terrain boundaries and the beginning of the next loop.
  await wait(12600);
  const { events, samples, starts, frames } = await read();
  const lag = events.map((e) => (e.now - e.at) * 1000).sort((a, b) => a - b);
  const p95 = lag[Math.floor(lag.length * 0.95)];
  const fps = (1000 * (frames.length - 1)) / (frames.at(-1) - frames[0]);
  const matched = events.filter((e) => starts.some((t) => Math.abs(e.at - t) < 0.000001)).length;
  console.log({
    fps: fps.toFixed(1),
    notes: events.length,
    matched,
    p95ms: p95.toFixed(1),
    maxMs: lag.at(-1)?.toFixed(1),
    peakRange: Math.max(...samples),
  });
  assert.deepEqual([...new Set(events.map((e) => e.track))].sort(), ['arp', 'bass', 'drums', 'harmony']);
  assert.ok(lag[0] >= 0 && matched === events.length && Math.max(...samples) > 20);
  assert.ok(events.at(-1).at - events[0].at > 11);
  await click('#voices [data-track=drums]');
  await wait(280);
  await reset();
  await wait(1200);
  const muted = (await read()).events;
  assert.ok(muted.length && muted.every((e) => e.track !== 'drums'));
  await click('#voices [data-track=drums]');
  await click('#view-tunnel');
  await reset();
  await wait(1200);
  assert.ok((await read()).events.some((e) => e.track === 'drums' && e.mode === 'tunnel'));
  await click('#view-flight');
  await click('#flight-play');
  await wait(300);
  await reset();
  await wait(700);
  assert.equal((await read()).events.length, 0);
  assert.ok(Math.max(...(await read()).samples) <= 1);
  console.log('Mute, unmute, tunnel, flight, pause and silence passed.');
  for (const [text, label] of [
    ['Dense city at night', 'City'],
    ['Autumn farm with mountains at dawn', 'Farmland'],
    ['outer space', 'Unrecognized'],
    ['misty forest with a river', 'Forest'],
  ]) {
    await submit('world', text);
    await page.waitForFunction(
      (label) => document.querySelector('#features').textContent.includes(label),
      label,
    );
    await wait(260);
  }
  await page.locator('#speed').fill('1.7');
  assert.equal(await page.innerText('#rate'), '1.7×');
  await click('#focus');
  await click('#show-controls');
  await click('#composer-open');
  assert.match(await page.innerText('#setup-modal'), /limited vocabulary/);
  assert.equal(await page.locator('#btn-mic').count(), 0);
  await page.keyboard.press('Escape');
  await submit('sound', 'only house organ, acid bass and 909 drums at 121 BPM');
  await page.waitForFunction(() => document.querySelector('#music-meta').textContent.includes('121'));
  const edited = await state();
  assert.equal(edited.tracks.harmony.inst, 'organ');
  assert.equal(edited.tracks.bass.inst, 'acid_bass');
  assert.equal(edited.tracks.drums.fx.drumKit, '909');
  assert.ok(edited.playing && !edited.tracks.arp);
  await click('#undo-flight');
  await page.waitForSelector('[data-track=arp]');
  assert.equal((await state()).bpm, 92);
  await click('#studio-open');
  await page.selectOption('#quantize-select', 'instant');
  await click('#btn-redo');
  await page.waitForFunction(() => document.querySelector('#session-badge').textContent.includes('121'));
  await click('.btn-track-solo');
  await wait(300);
  await reset();
  await wait(2600);
  const solo = (await read()).events;
  assert.ok(solo.length && solo.every((e) => e.track === 'harmony'));
  await click('.btn-track-solo');
  await click('#btn-drawer');
  await page.locator('[data-param=gain]').first().fill('55');
  await wait(350);
  assert.equal((await state()).tracks.harmony.gain, 0.55);
  await click('[data-drawer-tab=pianoroll]');
  await page.selectOption('#pr-track-select', 'bass');
  const pitch = (await state()).tracks.bass.notes[0].midi;
  await click('.pr-note');
  await click('#pr-pitch-up');
  await wait(300);
  assert.equal((await state()).tracks.bass.notes[0].midi, pitch + 1);
  await click('#drawer-close-btn');
  await click('#btn-perform');
  await page.waitForSelector('#performance-score');
  await click('#btn-perform');
  await page.selectOption('#preset-select', 'afterhours-techno');
  await wait(420);
  assert.equal((await state()).bpm, 128);
  await submit('prompt', 'set tempo to 116');
  await page.waitForFunction(() => document.querySelector('#session-badge').textContent.includes('116'));
  await click('#back-flight');
  await click('#flight-play');
  console.log(
    'World combinations, projection, speed, local composer help, prompt, undo/redo, solo, mixer, piano roll, Perform, preset and tempo passed.',
  );
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
}
