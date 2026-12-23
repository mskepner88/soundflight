import {
  fresh,
  validate,
  extraBars,
  extend,
  section,
  copySection,
  resizeSection,
  layout,
  clamp,
  patches,
  instrument,
  uid,
  time,
  audible,
} from './song.js';
import { database, pack, openSong, decode } from './storage.js';
import { Transport, output, safeName } from './engine.js';
import { view, $, btn, tone, waveform } from './view.js';
import { presets } from './landscape.js';
import { timeline } from './timeline.js';
import { talk } from './talk.js';
import { piano } from './roll.js';

let song = fresh(true),
  assets = new Map(),
  si = 0,
  ti = 0,
  ni = -1,
  db,
  map,
  lanes,
  rollHead;
let revision = 0,
  pending = false,
  timer,
  busy = false,
  hasBackup = true;
const undo = [],
  redo = [];
const wide = matchMedia('(min-width: 1040px)');
const layoutKey = 'soundflight-split-layout-v1';
let preference = 'split';
try {
  if (localStorage.getItem(layoutKey) === 'stacked') preference = 'stacked';
} catch {
  /* The workspace still works without persisted preferences. */
}

function reflow() {
  if (!map || document.body.classList.contains('expanded')) return;
  arrangement();
  editor(true);
  lanes.position(player.current, true);
  rollHead?.((player.current - map.sections[si].sec) / map.spb, true);
}
function layoutView() {
  const split = wide.matches && preference === 'split';
  document.body.classList.toggle('split', split && !document.body.classList.contains('expanded'));
  $('split').setAttribute('aria-pressed', split);
  $('stacked').setAttribute('aria-pressed', !split);
  reflow();
}
for (const id of ['split', 'stacked']) {
  $(id).onclick = () => {
    preference = id;
    try {
      localStorage.setItem(layoutKey, id);
    } catch {
      /* Session only. */
    }
    layoutView();
    window.scrollTo(0, 0);
  };
}
wide.addEventListener('change', layoutView);
layoutView();
const sky = view();
const selected = () => song.sections[si],
  track = () => song.tracks[ti];
const player = new Transport(
  (e) => {
    sky.note(e);
    lanes.hit(e.track.id);
  },
  () => transport(),
);
const status = (text, error = false) => {
  $('saved').textContent = text;
  $('saved').classList.toggle('error', error);
};
function notice(text) {
  clearTimeout(timer);
  $('notice').textContent = text;
  timer = setTimeout(() => ($('notice').textContent = ''), 6200);
}
function save() {
  if (!db || !hasBackup) {
    pending = true;
    status('Use Save copy', true);
    return;
  }
  const rev = ++revision;
  pending = true;
  status('Saving…');
  db.save(pack(song, assets))
    .then(() => {
      if (rev === revision) {
        pending = false;
        status('Saved locally');
      }
    })
    .catch(() => {
      if (rev === revision) {
        status('Save failed', true);
        notice('Local save failed. Use Save copy before closing.');
      }
    });
}
window.addEventListener('beforeunload', (e) => {
  if (pending) {
    e.preventDefault();
    e.returnValue = '';
  }
});
async function task(text, fn) {
  if (busy) return;
  busy = true;
  pause();
  $('work').textContent = text;
  $('busy').showModal();
  try {
    await fn();
  } catch (err) {
    notice(err.message || 'Operation failed. Check the file format.');
  } finally {
    busy = false;
    $('busy').close();
  }
}
$('busy').oncancel = (e) => e.preventDefault();
function snapshot() {
  return { song: structuredClone(song), assets: new Map(assets), si, ti, ni };
}
function restore(s) {
  song = s.song;
  assets = s.assets;
  si = s.si;
  ti = s.ti;
  ni = s.ni;
}
function history(from, to) {
  if (!from.length) return;
  pause();
  to.push(snapshot());
  restore(from.pop());
  render(true);
  save();
}
function change(fn, { mix = false, center = false } = {}) {
  if (!fn) {
    editor(false);
    return;
  }
  if (!mix) pause();
  const before = snapshot();
  try {
    fn();
    validate(song);
  } catch (err) {
    restore(before);
    render();
    notice(err.message);
    return;
  }
  undo.push(before);
  if (undo.length > 35) undo.shift();
  redo.length = 0;
  if (mix) player.mix(song);
  render(center);
  save();
}
function transport() {
  const playing = player.playing;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('play')
    .querySelector('path')
    .setAttribute('d', playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8Z');
  if (!playing) sky.clear();
}
function pause() {
  player.pause();
  transport();
}
function seek(pos) {
  player.seek(clamp(pos, 0, map.duration));
  transport();
  followSection(player.current);
  lanes?.position(player.current, true);
  rollHead?.((player.current - map.sections[si].sec) / map.spb, true);
}
async function toggle() {
  if (busy || $('play').disabled) return;
  if (player.playing) return pause();
  $('play').disabled = true;
  try {
    await player.play(song, assets);
  } catch (e) {
    notice(e.message);
  } finally {
    $('play').disabled = false;
    transport();
  }
}
function choose(s, t, sec) {
  if (sec !== undefined) seek(sec);
  if (!t?.audio || sec === undefined) si = song.sections.indexOf(s);
  ti = song.tracks.indexOf(t);
  ni = -1;
  render(true);
}
function arrangement() {
  lanes = timeline({
    song,
    assets,
    section: selected,
    track: track(),
    choose,
    seek,
    mix: (fn) => change(fn, { mix: true }),
  });
}
function editor(center) {
  const s = selected(),
    t = track();
  $('editor').hidden = !t;
  rollHead = null;
  if (!t) return;
  $('editor').style.setProperty('--tone', tone(t));
  $('track-name').value = t.name;
  $('edit-heading').textContent = t.audio ? 'Audio clip' : 'Piano roll';
  $('instrument').hidden = $('patch').hidden = $('clear').hidden = !!t.audio;
  $('audio').hidden = !t.audio;
  if (t.audio) {
    $('part-info').textContent = t.file + ' · ' + time(t.duration);
    const c = $('preview');
    c.width = Math.min(5000, c.clientWidth * 2);
    c.height = 180;
    waveform(c, assets.get(t.id).buffer, 0, t.duration, t);
    $('start').value = +t.start.toFixed(3);
    $('offset').value = +t.offset.toFixed(3);
    $('clip-length').value = +t.length.toFixed(3);
    $('audio-info').textContent =
      'Runs from ' +
      time(t.start) +
      ' to ' +
      time(t.start + t.length) +
      ' · Fixed in seconds across sections and tempo edits. Click the waveform to seek.';
    c.onclick = (e) =>
      seek(t.start + clamp((e.offsetX / c.clientWidth) * t.duration - t.offset, 0, t.length));
  } else {
    const part = s.parts[t.id] || [];
    $('patch').value = t.inst;
    $('part-info').textContent = s.name + ' · ' + part.length + ' notes';
    $('clear').disabled = !part.length;
    rollHead = piano({
      section: s,
      track: t,
      selected: ni,
      select: (i) => (ni = i),
      center,
      change,
      seek: (beat) => seek(map.sections[si].sec + beat * map.spb),
    });
  }
}
function render(center = false) {
  map = layout(song);
  if (player.position > map.duration) player.position = map.duration;
  $('title').value = song.title;
  $('bpm').value = song.bpm;
  $('world').value = song.world;
  $('speed').value = song.speed;
  for (const b of $('worlds').children) b.setAttribute('aria-pressed', b.title === song.world);
  $('duration').textContent = time(map.duration);
  $('extend').hidden = !extraBars(song);
  $('summary').textContent = map.beats / 4 + ' bars · ' + song.sections.length + ' sections';
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  sectionControls();
  sky.change(song.world);
  arrangement();
  editor(center);
  if (center) rollHead?.((player.current - map.sections[si].sec) / map.spb, true);
}
function sectionControls() {
  $('bars').value = selected().bars;
  $('section-name').value = selected().name;
  $('previous').disabled = si === 0;
  $('next').disabled = si === song.sections.length - 1;
  $('delete-section').disabled = song.sections.length === 1;
  $('section-range').textContent = time(map.sections[si].sec) + ' – ' + time(map.sections[si].end);
}
// Keep the score and flight on the same transport. Updating the active section
// must not seek, replace the ruler during a drag, or rebuild the audio graph.
function followSection(now) {
  const index = map.sections.findIndex((item) => now >= item.sec && now < item.end);
  if (index === -1 || index === si) return;
  si = index;
  ni = -1;
  sectionControls();
  lanes?.highlight();
  if (!track()?.audio && !document.body.classList.contains('expanded')) editor(true);
}
function frame() {
  const now = player.current,
    clock = player.clock;
  if (player.playing) followSection(now);
  const active = map.sections.find((item) => now >= item.sec && now < item.end);
  $('clock').textContent = time(now);
  const bar = 1 + Math.floor(now / map.spb / 4);
  $('now').textContent =
    now >= map.duration ? 'End' : active ? active.s.name + ' · Bar ' + bar : 'Audio tail';
  if (!document.body.classList.contains('expanded')) {
    lanes.position(now, player.playing);
    rollHead?.((now - map.sections[si].sec) / map.spb, player.playing);
  }
  const metrics = player.sample();
  $('level').style.width = Math.min(100, metrics.rms * 240) + '%';
  sky.draw(clock, player.playing, metrics, song.speed);
  requestAnimationFrame(frame);
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function incoming(project) {
  if (
    !confirm(
      'Replace the current project and its local autosave? Use Save copy first to keep a portable backup.',
    )
  )
    return;
  pause();
  song = project.song;
  assets = project.assets;
  si = ti = 0;
  ni = -1;
  undo.length = redo.length = 0;
  player.position = 0;
  $('zoom').value = 1;
  $('lanes').scrollLeft = 0;
  hasBackup = true;
  render(true);
  save();
}
$('play').onclick = toggle;
$('stop').onclick = () => seek(0);
$('undo').onclick = () => history(undo, redo);
$('redo').onclick = () => history(redo, undo);
$('new').onclick = () => incoming({ song: fresh(), assets: new Map() });
$('save').onclick = () => {
  download(pack(song, assets), safeName(song.title) + '.flight');
  if (!db || !hasBackup) pending = false;
};
$('open').onclick = () => $('project-file').click();
$('project-file').onchange = (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) task('Opening project…', async () => incoming(await openSong(file)));
};
$('import').onclick = () => $('audio-files').click();
$('audio-files').onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  task('Reading local audio…', async () => {
    const ready = [];
    for (const file of files) {
      const asset = await decode(file);
      const duration = asset.buffer.duration;
      const t = {
        id: uid(),
        audio: true,
        name: file.name.replace(/\.[^.]+$/, '').slice(0, 64) || 'Audio',
        file: file.name,
        gain: 0.8,
        muted: false,
        solo: false,
        start: 0,
        offset: 0,
        length: duration,
        duration,
      };
      ready.push({ asset, t });
    }
    change(() => {
      ti = song.tracks.length;
      ni = -1;
      for (const { asset, t } of ready) {
        song.tracks.push(t);
        assets.set(t.id, asset);
      }
    });
  });
};
$('export').onclick = () => {
  $('export-details').textContent =
    time(map.duration) + ' · ' + audible(song).length + ' enabled tracks · Entire arrangement';
  $('exports').showModal();
};
for (const b of document.querySelectorAll('[data-export]'))
  b.onclick = () => {
    $('exports').close();
    const kind = b.dataset.export;
    task('Rendering entire song…', async () => {
      const options = {
        rate: Number($('wav-rate').value),
        tailSeconds: Number($('wav-tail').value),
        compensate: $('wav-mode').value === 'align',
      };
      const blob = await output(song, assets, kind, (label) => ($('work').textContent = label), options);
      download(blob, safeName(song.title) + '.' + kind);
    });
  };
$('help').onclick = () => $('guide').showModal();
talk({
  song: () => song,
  pause,
  preview: (text) => sky.change(text || song.world),
  command(name) {
    if (name === 'play' || name === 'pause') {
      if (player.playing !== (name === 'play')) toggle();
      return true;
    }
    if ($(name).disabled) return false;
    $(name).click();
    return true;
  },
  change(fn, mix) {
    let result = [];
    // Skip an empty undo step when nothing was different.
    const before = JSON.stringify(song);
    const trial = structuredClone(song);
    if (!fn(trial)?.length && JSON.stringify(trial) === before) return result;
    change(() => (result = fn(song) || []), { mix, center: true });
    si = Math.min(si, song.sections.length - 1);
    ti = Math.min(ti, song.tracks.length - 1);
    render(true);
    return result;
  },
  replace(next) {
    change(
      () => {
        validate(next);
        song = next;
        assets = new Map();
        si = ti = 0;
        ni = -1;
      },
      { center: true },
    );
    if (song === next) seek(0);
  },
});
$('title').onchange = (e) => change(() => (song.title = e.target.value.trim() || song.title));
$('bpm').onchange = (e) => change(() => (song.bpm = clamp(Math.round(+e.target.value), 40, 220)));
$('speed').onchange = (e) => change(() => (song.speed = +e.target.value), { mix: true });
for (const [name, text] of presets) {
  const b = btn(name, () => {
    if (song.world !== text) change(() => (song.world = text), { mix: true });
  });
  b.title = text;
  $('worlds').append(b);
}
$('world-form').onsubmit = (e) => {
  e.preventDefault();
  change(() => (song.world = $('world').value.trim() || song.world), { mix: true });
  $('world').blur();
};
$('flight').onclick = () => $('expand').click();
$('expand').onclick = () => {
  const on = document.body.classList.toggle('expanded');
  $('expand').textContent = on ? 'Show editor' : 'Expand flight';
  window.scrollTo(0, 0);
  layoutView();
  $(!on && wide.matches ? 'flight' : 'expand').focus({ preventScroll: true });
};
$('zoom').oninput = () => {
  arrangement();
  lanes.position(player.current, true);
};
$('section-name').onchange = (e) =>
  change(() => (selected().name = e.target.value.trim() || selected().name));
$('bars').onchange = (e) => {
  const s = selected(),
    bars = clamp(Math.round(+e.target.value), 1, 64);
  if (
    Object.values(s.parts).some((notes) => notes.some((n) => n.at + n.len > bars * 4)) &&
    !confirm('Shorten this section and trim the notes past its end?')
  ) {
    e.target.value = s.bars;
    return;
  }
  change(
    () => {
      resizeSection(s, bars);
      ni = -1;
    },
    { center: true },
  );
};
function move(delta) {
  change(() => {
    const [s] = song.sections.splice(si, 1);
    si += delta;
    song.sections.splice(si, 0, s);
  });
  seek(map.sections[si].sec);
}
$('previous').onclick = () => move(-1);
$('next').onclick = () => move(1);
function insert(copy) {
  change(
    () => {
      const s = copy ? copySection(selected()) : section('Section ' + (song.sections.length + 1));
      song.sections.splice(++si, 0, s);
      ni = -1;
    },
    { center: true },
  );
  seek(map.sections[si].sec);
}
$('extend').onclick = () => {
  const bars = extraBars(song);
  if (song.sections.length + Math.ceil(bars / 8) > 256)
    return notice('Too many sections. Increase the length of existing sections first.');
  change(
    () => {
      si = song.sections.length;
      extend(song);
      ni = -1;
      if (track()?.audio)
        ti = Math.max(
          0,
          song.tracks.findIndex((t) => !t.audio),
        );
    },
    { center: true },
  );
  seek(map.sections[si].sec);
};
$('duplicate').onclick = () => insert(true);
$('add-section').onclick = () => insert(false);
$('delete-section').onclick = () => {
  if (confirm('Remove this section and its instrument notes? Imported audio will stay in place.'))
    change(
      () => {
        song.sections.splice(si, 1);
        si = Math.min(si, song.sections.length - 1);
        ni = -1;
      },
      { center: true },
    );
};
$('add-instrument').onclick = () =>
  change(
    () => {
      ti = song.tracks.length;
      ni = -1;
      song.tracks.push(instrument('disco_piano', 'Instrument ' + (ti + 1)));
    },
    { center: true },
  );
$('delete-track').onclick = () => {
  if (!confirm('Remove this entire track from the song?')) return;
  change(
    () => {
      const id = track().id;
      assets.delete(id);
      for (const s of song.sections) delete s.parts[id];
      song.tracks.splice(ti, 1);
      ti = Math.max(0, Math.min(ti, song.tracks.length - 1));
      ni = -1;
    },
    { center: true },
  );
};
$('track-name').onchange = (e) => change(() => (track().name = e.target.value.trim() || track().name));
$('patch').replaceChildren(...Object.entries(patches).map(([k, [name]]) => new Option(name, k)));
$('patch').onchange = (e) =>
  change(
    () => {
      track().inst = e.target.value;
      ni = -1;
    },
    { center: true },
  );
$('clear').onclick = () =>
  change(() => {
    delete selected().parts[track().id];
    ni = -1;
  });
$('align').onclick = () => change(() => (track().start = player.current));
$('start').onchange = (e) => change(() => (track().start = Math.max(0, +e.target.value)));
$('offset').onchange = (e) =>
  change(() => {
    const t = track(),
      end = t.offset + t.length;
    t.offset = clamp(+e.target.value, 0, t.duration - 0.001);
    t.length = clamp(end - t.offset, 0.001, t.duration - t.offset);
  });
$('clip-length').onchange = (e) =>
  change(() => (track().length = clamp(+e.target.value, 0.001, track().duration - track().offset)));
$('untrim').onclick = () =>
  change(() => {
    track().offset = 0;
    track().length = track().duration;
  });
document.addEventListener('keydown', (e) => {
  if (busy || document.querySelector('dialog[open]') || e.target.closest('input,select,textarea')) return;
  if (e.metaKey || e.ctrlKey) {
    if (e.key.toLowerCase() === 'z') {
      e.preventDefault();
      $(e.shiftKey ? 'redo' : 'undo').click();
    }
    return;
  }
  if (e.repeat || e.altKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    toggle();
  }
  if (e.key.toLowerCase() === 'f' || (e.key === 'Escape' && document.body.classList.contains('expanded')))
    $('expand').click();
  if (['Delete', 'Backspace'].includes(e.key) && track() && !track().audio && ni >= 0)
    $('delete-note').click();
});
// Pause before a note drag or text edit can cross into a different section.
for (const id of ['roll', 'note-tools', 'section-name', 'bars']) {
  $(id).addEventListener(
    'pointerdown',
    () => {
      if (player.playing) pause();
    },
    true,
  );
}
document.addEventListener('focusin', (e) => {
  if (player.playing && e.target.matches('#section-name, #bars, #note-tools input, #note-tools select'))
    pause();
});
// Height-only changes (including a phone keyboard) are handled by CSS and the canvas observer.
let resizeTimer,
  lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (lastWidth === window.innerWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(reflow, 100);
});
$('busy').showModal();
$('work').textContent = 'Opening song…';
try {
  db = await database();
  const previous = await db.read();
  if (previous) ({ song, assets } = await openSong(previous));
  status(previous ? 'Saved locally' : 'Local demo');
} catch {
  hasBackup = false;
  status('Use Save copy', true);
  notice('Could not read local storage. Autosave is off to protect existing data.');
} finally {
  $('busy').close();
}
render(true);
transport();
frame();
