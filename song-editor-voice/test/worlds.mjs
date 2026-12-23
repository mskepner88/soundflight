// Muted Chromium check of the quick world buttons and the canyon renderer.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { serve } from '../serve.mjs';
import { presets } from '../public/landscape.js';

const cached = homedir() + '/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const { chromium } = await import(
  process.env.PLAYWRIGHT_PATH || (existsSync(cached) ? cached : 'playwright')
);
const server = serve(0);
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({ channel: 'chromium', args: ['--mute-audio'] });
  const p = await browser.newPage({ viewport: { width: 1600, height: 900 }, acceptDownloads: false });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  // Shader compile failures arrive as console errors or warnings.
  p.on('console', (m) => {
    if (m.type() === 'error' || /shader|program/i.test(m.text())) errors.push(m.text().slice(0, 300));
  });
  await p.route('**/*', (r) => (r.request().url().startsWith(url + '/') ? r.continue() : r.abort()));
  await p.addInitScript(() => {
    const real = AudioContext;
    window.AudioContext = class extends real {
      constructor() {
        super({ sinkId: { type: 'none' } });
      }
    };
  });
  await p.goto(url);
  await p.waitForSelector('#head');
  await p.waitForSelector('#busy', { state: 'hidden' });
  const button = (name) => p.locator('#worlds').getByRole('button', { name, exact: true });
  const pressed = () => p.locator('#worlds [aria-pressed=true]').allInnerTexts();
  assert.deepEqual(await p.locator('#worlds button').allInnerTexts(), presets.map(([name]) => name));
  assert.deepEqual(await pressed(), ['River']);
  const notes = await p.locator('.note').count();

  // Switch during playback. The transport must keep running.
  await p.click('#play');
  await p.waitForFunction(() => document.querySelector('#clock').textContent > '0:00.3');
  for (const [name, text] of [...presets.slice(1), presets[0]]) {
    await button(name).click();
    assert.deepEqual(await pressed(), [name]);
    assert.equal(await p.inputValue('#world'), text);
    await p.waitForTimeout(250);
    assert.equal(await p.getAttribute('#play', 'aria-label'), 'Pause', name + ' stopped the song');
  }
  await p.click('#play');
  assert.match(await p.innerText('#land'), /River/);
  await button('Canyon').click();
  assert.match(await p.innerText('#land'), /Canyon · River · sunset/);
  await p.click('#undo');
  assert.deepEqual(await pressed(), ['River']);
  await p.click('#redo');
  assert.deepEqual(await pressed(), ['Canyon']);
  await p.fill('#world', 'Low flight through a dry granite canyon');
  await p.press('#world', 'Enter');
  assert.deepEqual(await pressed(), []);
  await button('Canyon').click();
  await p.waitForFunction(() => document.getElementById('saved').textContent === 'Saved locally');
  await p.reload();
  await p.waitForSelector('#head');
  assert.deepEqual(await pressed(), ['Canyon']);
  assert.ok(notes > 0 && (await p.locator('.note').count()) === notes);
  console.log('Quick worlds, playback, undo, typing and reload passed');

  for (const [w, h] of [
    [3840, 1080],
    [1600, 900],
    [1040, 700],
    [820, 920],
    [469, 863],
    [390, 844],
  ])
    for (const expanded of [false, true]) {
      await p.setViewportSize({ width: w, height: h });
      if (expanded) await p.click('#expand');
      await p.waitForTimeout(250);
      const clash = await p.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        const row = rect('#worlds'),
          sky = rect('#sky');
        const hit = ['#land', '#world-form', '.glass'].filter((s) => {
          const r = rect(s);
          return r.left < row.right && r.right > row.left && r.top < row.bottom && r.bottom > row.top;
        });
        if (row.left < sky.left || row.right > sky.right || row.bottom > sky.bottom) hit.push('edge');
        return hit;
      });
      assert.deepEqual(clash, [], 'Overlap at ' + w + (expanded ? ' expanded' : ''));
      if (expanded) await p.click('#expand');
    }
  console.log('Quick worlds fit from 390 to 3840 px, split, stacked and expanded');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.close();
}
