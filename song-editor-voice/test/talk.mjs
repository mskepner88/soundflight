// Muted Chromium check of the talk bar: a simulated microphone, stand-in speech and
// planning models, follow-ups, cancelling, and tapping a beat on the space bar.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../serve.mjs';

const cached = homedir() + '/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_PATH || (existsSync(cached) ? cached : 'playwright'));
// Two seconds of tone, then silence, so the recorder should stop by itself.
const folder = mkdtempSync(join(tmpdir(), 'soundflight-talk-')),
  clip = join(folder, 'clip.wav'),
  rate = 48000,
  wav = Buffer.alloc(44 + rate * 12 * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24);
wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(wav.length - 44, 40);
for (let i = 0; i < rate * 2; i++) wav.writeInt16LE(Math.sin((i * 2 * Math.PI * 440) / rate) * 9000, 44 + i * 2);
writeFileSync(clip, wav);

const heard = [],
  asked = [];
let words = 'low over a snowy canyon at dawn with pads and a huge chorus';
const song = {
  action: 'new', world: 'Low flight over a snowy canyon at dawn', title: 'First Light', bpm: 100, key: 'G major', feel: 'pop',
  sections: [
    { name: 'Intro', bars: 4, intensity: 'quiet', chords: ['G', 'D', 'Em', 'C'], playing: ['pads'] },
    { name: 'Chorus', bars: 8, intensity: 'huge', chords: ['C', 'G', 'D', 'Em'], playing: ['pads', 'bass', 'lead', 'drums'] },
    { name: 'Outro', bars: 4, intensity: 'soft', chords: ['G', 'D', 'Em', 'C'], playing: ['pads'] },
  ],
};
const ai = {
  warm() {},
  stop() {},
  async hear(pcm) {
    heard.push(pcm);
    return words;
  },
  async *plan(text, current, beat, signal) {
    asked.push({ text, current, beat });
    if (/broken/.test(text)) throw Error('The plan came back incomplete. Try again.');
    if (/wait/.test(text)) {
      yield { world: 'A desert at night' };
      await new Promise((_, no) => signal.addEventListener('abort', () => no(Error('stopped'))));
    }
    if (/city/.test(text)) return yield* [{ world: 'A city at night' }, { plan: { action: 'change', world: 'A city at night' } }];
    if (/strings/.test(text)) return yield { plan: { action: 'change', edit: [{ section: 2, add: ['strings'] }] } };
    yield { world: song.world };
    yield { writing: 'Chorus' };
    yield { plan: song };
  },
};
const server = serve(0, ai);
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  for (const [headers, path] of [[{}, '/api/plan'], [{ Origin: 'http://evil.test' }, '/api/hear'], [{ Origin: 'null' }, '/api/warm']])
    assert.equal((await fetch(url + path, { method: 'POST', headers, body: '{}' })).status, 403, 'other pages are refused');
  browser = await chromium.launch({
    channel: 'chromium',
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + clip + '%noloop'],
  });
  const p = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load/.test(m.text()) && errors.push(m.text()));
  await p.goto(url);
  await p.waitForSelector('#busy', { state: 'hidden' });
  const status = () => p.textContent('#heard');
  const until = (re) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById('heard').textContent), re.source);
  const ask = async (text) => {
    await p.fill('#ask', text);
    await p.press('#ask', 'Enter');
  };

  await p.click('#mic');
  await until(/Listening/);
  await p.waitForFunction(() => +document.getElementById('mic').style.getPropertyValue('--level') > 0.05);
  await until(/First Light: 3 sections/);
  assert.equal(heard.length, 1);
  const seconds = heard[0].length / 32000;
  assert.ok(seconds > 3.5 && seconds < 7, 'stopped by itself after a pause: ' + seconds);
  // The tone survives the change of sample rate.
  let crossings = 0;
  const from = 16000 * 0.6;
  for (let i = from; i < from + 16000; i++) if (heard[0].readInt16LE(i * 2) < 0 !== heard[0].readInt16LE(i * 2 + 2) < 0) crossings++;
  assert.ok(Math.abs(crossings / 2 - 440) < 12, 'pitch ' + crossings / 2);
  assert.equal(await p.inputValue('#title'), 'First Light');
  assert.equal(await p.inputValue('#bpm'), '100');
  assert.match(await p.textContent('#land'), /Canyon · Snow · dawn/);
  assert.equal(await p.getAttribute('#play', 'aria-label'), 'Play', 'nothing plays by itself');
  console.log('Microphone, automatic stop, speech, new song passed');

  await ask('make it a city at night');
  await until(/city, night/);
  assert.equal(await p.inputValue('#title'), 'First Light');
  assert.equal(asked.at(-1).current.sections[1].name, 'Chorus');
  const tracks = await p.locator('.track').count();
  await ask('add strings to the chorus and a singer');
  await until(/Chorus: strings in\. It cannot sing yet/);
  assert.equal(await p.locator('.track').count(), tracks + 1);
  const calls = asked.length;
  await ask('Undo that.');
  await until(/Undone/);
  assert.equal(await p.locator('.track').count(), tracks);
  await ask('redo');
  assert.equal(asked.length, calls, 'simple commands need no model');
  await ask('wait here');
  await until(/Flying to: A desert/);
  assert.match(await p.textContent('#land'), /Desert/);
  await p.click('#send');
  await until(/Nothing changed/);
  assert.match(await p.textContent('#land'), /City/, 'cancelling flies back');
  await ask('broken');
  await until(/incomplete/);
  assert.equal(await p.inputValue('#ask'), 'broken', 'words are kept to try again');
  console.log('Follow-ups, undo, cancel and errors passed');

  // Boom, clap, boom-boom, clap at 100 BPM, three times.
  await p.click('#tap');
  const playing = await p.getAttribute('#play', 'aria-label');
  const tap = (steps, bpm) =>
    p.evaluate(
      async ([steps, bpm]) => {
        const start = performance.now() + 60;
        for (const s of steps) {
          const at = start + (s * 15000) / bpm;
          while (performance.now() < at) await new Promise((r) => setTimeout(r, Math.max(0, at - performance.now() - 2)));
          for (const type of ['keydown', 'keyup'])
            document.activeElement.dispatchEvent(new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
        }
      },
      [steps, bpm],
    );
  const bar = [0, 4, 8, 10, 12];
  await tap([0, 1, 2].flatMap((b) => bar.map((s) => s + b * 16)), 100);
  assert.match(await p.textContent('#beat-info'), /^(99|100|101) BPM · one bar rhythm$/);
  assert.deepEqual(await p.$$eval('#beat-steps i', (x) => x.flatMap((e, i) => (e.classList.contains('on') ? [i] : []))), bar);
  assert.equal(await p.getAttribute('#play', 'aria-label'), playing, 'Space does not start the song');
  await p.click('#beat-double');
  assert.match(await p.textContent('#beat-info'), /^(198|200|202) BPM/);
  await p.click('#beat-half');
  await p.locator('#pad').focus();
  await p.keyboard.press('Enter');
  await until(/follow your beat/);
  assert.ok(await p.isVisible('#beat-chip'));
  await ask('a brand new song');
  await until(/First Light/);
  assert.deepEqual(asked.at(-1).beat.steps, bar, 'the next song uses the beat');
  assert.ok(await p.isHidden('#beat-chip'));
  assert.match(await p.inputValue('#bpm'), /^(99|100|101)$/);
  // Real key presses, then Escape leaves without changing anything.
  await p.click('#tap');
  for (let i = 0; i < 5; i++) {
    await p.keyboard.press('Space');
    await p.waitForTimeout(400);
  }
  assert.match(await p.textContent('#beat-info'), /BPM · steady beat/);
  await p.keyboard.press('Escape');
  assert.ok(await p.isHidden('#tapper'));
  await p.locator('#expand').evaluate((e) => e.blur());
  await p.evaluate(() => document.activeElement.blur());
  await p.keyboard.press('Space');
  await p.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Pause');
  await p.keyboard.press('Space');
  console.log('Tap a beat, half and double, Space back to play passed');

  await p.waitForFunction(() => document.getElementById('saved').textContent === 'Saved locally');
  await p.reload();
  await p.waitForSelector('#busy', { state: 'hidden' });
  assert.equal(await p.inputValue('#title'), 'First Light');
  for (const [w, h] of [[3840, 1080], [1600, 900], [1040, 700], [820, 920], [469, 863], [390, 844]])
    for (const state of ['plain', 'tapping', 'expanded']) {
      await p.setViewportSize({ width: w, height: h });
      if (state === 'tapping') await p.click('#tap');
      if (state === 'expanded') await p.click('#expand');
      await p.waitForTimeout(200);
      const problem = await p.evaluate(() => {
        const bar = document.getElementById('talk').getBoundingClientRect(),
          sky = document.getElementById('sky').getBoundingClientRect();
        if (bar.bottom > sky.top + 1) return 'covers the flight';
        if (document.documentElement.scrollWidth > innerWidth) return 'page scrolls sideways';
        if (sky.height < 120) return 'flight is only ' + sky.height;
        for (const e of document.querySelectorAll('#talk button, #talk input')) {
          const r = e.getBoundingClientRect();
          if (r.width && (r.right > innerWidth || r.left < 0 || e.scrollWidth > e.clientWidth + 1) && e.id !== 'ask') return e.id + ' is cut off';
        }
      });
      assert.equal(problem, undefined, w + ' ' + state + ': ' + problem);
      if (state === 'tapping') await p.click('#beat-cancel');
      if (state === 'expanded') await p.click('#expand');
    }
  console.log('Talk bar fits from 390 to 3840 px');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
}
