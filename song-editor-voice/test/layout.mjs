import assert from 'node:assert/strict';

export async function checkLayouts(p, ready) {
  const click = (id) => p.locator('#' + id).click();
  const size = async (width, height) => {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
  };
  for (const [w, h] of [
    [3840, 1080],
    [1920, 1080],
    [1360, 768],
    [1040, 700],
    [820, 920],
    [390, 844],
  ]) {
    await size(w, h);
    const layout = await p.evaluate(() => {
      const rect = (id) => document.querySelector(id).getBoundingClientRect();
      const sky = rect('#scene');
      const visible = (selector) => rect(selector).width > 0 && rect(selector).right <= innerWidth + 1;
      return {
        split: document.body.classList.contains('split'),
        world: [sky.x, sky.width, sky.bottom].map(Math.round),
        beside: ['nav', '#lanes', '#roll', '#note-tools'].every(
          (id) => rect(id).x >= innerWidth / 2 && rect(id).bottom <= innerHeight + 1,
        ),
        below: rect('main').top >= sky.bottom - 1,
        fits:
          document.documentElement.scrollWidth <= innerWidth &&
          [
            '#play',
            '#bpm',
            '#import',
            '#expand',
            '#zoom',
            '#speed',
            '.track input',
            '#pitch',
            '#delete-note',
            '#export',
          ].every(visible),
        modeSwitch: visible('#layouts'),
      };
    });
    assert.ok(layout.fits, 'Controls at ' + w);
    assert.equal(layout.modeSwitch, w >= 1040);
    assert.equal(layout.split, w >= 1040);
    if (w >= 1040) {
      assert.deepEqual(layout.world, [0, w / 2, h]);
      assert.ok(layout.beside, 'Entire score visible at ' + w);
    } else assert.ok(layout.below);
    console.log('Layout', w, h, layout.split ? 'split' : 'stacked');
  }
  await click('expand');
  await p.keyboard.press('Escape');
  assert.ok(await p.isVisible('#roll'));
  await size(1920, 1080);
  await p.waitForSelector('body.split');
  await click('stacked');
  await p.reload();
  await ready();
  assert.equal(await p.getAttribute('#stacked', 'aria-pressed'), 'true');
  await click('split');
  await p.locator('.note[data-index="0"]').click();
  await p.keyboard.press('f');
  await p.waitForSelector('body.expanded');
  await click('expand');
  assert.equal(await p.getAttribute('#split', 'aria-pressed'), 'true');
  assert.equal(await p.inputValue('#pitch'), '50');
  assert.equal(await p.locator('.note.sel').count(), 1);

  // Measure DOM head positions against the same audio-clock sample used to draw each frame.
  await p.evaluate(async () => {
    const { Transport } = await import('/engine.js');
    const sample = Transport.prototype.sample;
    qa.canvas = document.querySelector('#scene');
    qa.frames = [];
    Transport.prototype.sample = function () {
      qa.player = this;
      if (this.playing && !document.body.classList.contains('expanded')) {
        const el = (id) => document.getElementById(id);
        const x = (id) => el(id).getBoundingClientRect().left;
        const section = el('section-name').value;
        const timeline = ((x('head') - x('ruler')) / el('ruler').getBoundingClientRect().width) * 120;
        const beat =
          (x('roll-head') - x('barline')) / parseFloat(el('grid').style.getPropertyValue('--beat'));
        const roll = ((beat + (section === 'Intro' ? 0 : 16)) * 60) / 112;
        qa.frames.push({ section, timeline, roll, audio: this.current, hidden: el('roll-head').hidden });
      }
      return sample.call(this);
    };
  });
  const r = await p.locator('#ruler').boundingBox();
  await p.mouse.click(r.x + (r.width * 6) / 120, r.y + 9);
  await click('play');
  await p.waitForFunction(() => qa.player?.current > 6.3);
  const progress = async () =>
    p.evaluate(() => {
      if (!qa.player.playing || qa.contexts !== 1 || document.querySelector('#scene') !== qa.canvas)
        throw Error('Transport or canvas replaced');
      return qa.player.current;
    });
  const start = await progress();
  await click('stacked');
  assert.ok((await progress()) >= start);
  await click('flight');
  assert.ok(!(await p.isVisible('main')));
  const flight = await progress();
  await p.keyboard.press('Escape');
  assert.equal(await p.getAttribute('#stacked', 'aria-pressed'), 'true');
  await click('split');
  await p.waitForFunction(() => qa.frames.filter((f) => f.section === 'Verse').length >= 3);
  assert.ok((await progress()) > flight);
  assert.equal(await p.innerText('.sections .current'), 'Verse');
  await click('play');
  const frames = await p.evaluate(() => qa.frames);
  assert.ok(frames.some((f) => f.section === 'Intro'));
  assert.ok(frames.every((f) => !f.hidden));
  const heads = Math.max(...frames.map((f) => Math.abs(f.timeline - f.roll)));
  const clock = Math.max(...frames.map((f) => Math.abs(f.timeline - f.audio)));
  console.log('Seconds, maximum observed difference', { frames: frames.length, heads, clock });
  assert.ok(heads < 0.02);
  assert.ok(clock < 0.12);
  await click('stop');
  assert.equal(await p.inputValue('#section-name'), 'Intro');
  // A long section should scroll both rulers to the cue, including on return from Flight.
  const endOfChorus = await p.locator('#ruler').boundingBox();
  await p.mouse.click(endOfChorus.x + (endOfChorus.width * 58) / 120, endOfChorus.y + 9);
  assert.equal(await p.inputValue('#section-name'), 'Chorus');
  await p.locator('#zoom').press('End');
  await click('flight');
  await click('expand');
  for (const [panel, head] of [
    ['lanes', 'head'],
    ['roll', 'roll-head'],
  ]) {
    const visible = await p.evaluate(
      ([panel, head]) => {
        const box = document.getElementById(panel);
        const x = document.getElementById(head).getBoundingClientRect().x;
        return (
          box.scrollLeft > 0 && x >= box.getBoundingClientRect().left && x < box.getBoundingClientRect().right
        );
      },
      [panel, head],
    );
    assert.ok(visible, 'Cue visible in ' + panel);
  }
  await p.locator('.sections button').last().click();
  assert.equal(await p.inputValue('#section-name'), 'Outro');
  await click('stop');
  await p.waitForFunction(() => document.querySelector('#lanes').scrollLeft === 0);
  await size(1360, 880);
  await p.reload();
  await ready();
  assert.equal(await p.getAttribute('#split', 'aria-pressed'), 'true');
  assert.equal(await p.evaluate(() => qa.contexts), 0);
}
