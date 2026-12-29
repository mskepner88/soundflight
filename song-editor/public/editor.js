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
  visualRoles,
  visualShapes,
  visualLanes,
  visualHeights,
  visualReacts,
  guessRole,
  visualPreset,
  resolveVisual,
  resolveFlyer,
  resolveLyrics,
  cameraPresets,
  stuntPresets,
} from './song.js';
import { database, pack, openSong, decode } from './storage.js';
import { Transport, output, safeName } from './engine.js';
import { view, $, btn, tone, waveform } from './view.js';
import { hues } from './flight.js';
import { describe, presets } from './landscape.js';
import { worldThumbs, worldMeta } from './world-thumbs.js';
import { flyerPresets, flyerFormations, flyerTrails } from './flyer-spec.js';
import { flyerStunts, stuntByKey } from './flyer-stunts.js';
import { createVideoRecorder, videoAspects } from './record.js';
import { parseLyrics, activeLyric, lyricStyles, lyricSizes, lyricPositions } from './lyrics.js';
import { talk } from './talk.js';
import { timeline } from './timeline.js';
import { piano } from './roll.js';
import { createHueSync } from './hue-sync.js';
import { createJamMode } from './jam-mode.js';
import { createStageVideo } from './stage-video.js';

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
  hasBackup = true,
  synthVisualsOpen = false,
  deepVisualsOpen = false,
  videoRec = null,
  lyricCues = [],
  currentLyric = null;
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
    hueSync.onHit(e);
  },
  () => {
    if (videoRec?.active) stopVideoRecording();
    transport();
    jamMode?.onSongEnd();
  },
);
const hueSync = createHueSync({
  $,
  getBpm: () => song.bpm || 128,
  getWorldKey: () => matchWorldVisual(song.world).label.split(' · ')[0],
  notice,
});
const stageVideo = createStageVideo({
  $,
  sky,
  hasSongAudio: () => song.tracks.some((t) => t.audio),
  importFiles: async (files) => {
    if (!files?.length) return;
    await task('Reading audio from video…', async () => {
      const ready = [];
      for (const file of files) {
        const asset = await decode(file);
        const duration = asset.buffer.duration;
        ready.push({
          file,
          asset,
          duration,
          name: file.name.replace(/\.[^.]+$/, '') || 'Video Audio',
        });
      }
      change(() => {
        for (const item of ready) {
          const id = uid();
          assets.set(id, item.asset);
          song.tracks.push({
            id,
            name: item.name,
            audio: true,
            file: item.file.name,
            start: 0,
            duration: item.duration,
            offset: 0,
            length: item.duration,
            gain: 1,
            muted: false,
            solo: false,
            visual: visualPreset(guessRole(item.name)),
          });
          ti = song.tracks.length - 1;
        }
      });
    });
  },
  notice,
});
const jamMode = createJamMode({
  $,
  getSong: () => song,
  getAssets: () => assets,
  player,
  startPlayback: async () => {
    if (!player.playing) await toggle();
  },
  stopPlayback: () => {
    if (player.playing) pause();
  },
  seekTo: (sec) => seek(sec),
  sky,
  onHueBurst: (kind) => hueSync.burst(kind),
  notice,
});
function stopVideoRecording() {
  if (!videoRec) return;
  const r = videoRec;
  videoRec = null;
  $('rec-bar').hidden = true;
  r.stop();
}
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
  const iconPath = playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8Z';
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('play').querySelector('path').setAttribute('d', iconPath);
  const sp = $('sky-play');
  if (sp) {
    sp.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    sp.classList.toggle('playing', playing);
    sp.querySelector('path')?.setAttribute('d', iconPath);
    const lbl = sp.querySelector('span');
    if (lbl) lbl.textContent = playing ? 'Pause' : 'Play';
  }
  if (!playing) sky.clear();
  hueSync.setPlaying(playing);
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
  if ($('sky-play')) $('sky-play').disabled = true;
  try {
    await player.play(song, assets);
  } catch (e) {
    notice(e.message);
  } finally {
    $('play').disabled = false;
    if ($('sky-play')) $('sky-play').disabled = false;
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
function syncVisualControls(t) {
  const v = resolveVisual(t);
  const color = v.color || hues[v.role] || hues.lead;
  const showPanel = !!t.audio || synthVisualsOpen;
  $('vis-role').hidden = !t.audio;
  $('vis-toggle').hidden = !!t.audio;
  $('vis-toggle').setAttribute('aria-expanded', synthVisualsOpen);
  $('visuals').hidden = !showPanel;
  $('vis-role').value = v.role;
  $('vis-color').value = color;
  $('vis-shape').value = v.shape;
  $('vis-lane').value = v.lane;
  $('vis-height').value = v.height;
  $('vis-react').value = v.react;
  $('vis-react-wrap').hidden = !t.audio;
  $('vis-rate-wrap').hidden = !t.audio;
  $('vis-sens-wrap').hidden = !t.audio;
  $('visual-deep').hidden = !deepVisualsOpen;
  $('vis-deep-toggle').setAttribute('aria-expanded', deepVisualsOpen);
  $('vis-deep-toggle').textContent = deepVisualsOpen ? 'Fewer controls' : 'Deep tuning';
  $('vis-x').value = v.x;
  $('vis-x-val').textContent = (v.x > 0 ? '+' : '') + Number(v.x).toFixed(1);
  $('vis-y').value = v.y;
  $('vis-y-val').textContent = (v.y > 0 ? '+' : '') + Number(v.y).toFixed(1);
  $('vis-dist').value = v.distance;
  $('vis-dist-val').textContent = Math.round(v.distance);
  $('vis-spread').value = v.spread;
  $('vis-spread-val').textContent = Number(v.spread).toFixed(2);
  $('vis-size').value = v.size;
  $('vis-size-val').textContent = Number(v.size).toFixed(2);
  $('vis-drift').value = v.drift;
  $('vis-drift-val').textContent = Number(v.drift).toFixed(2);
  $('vis-rate').value = v.rate;
  $('vis-rate-val').textContent = Number(v.rate).toFixed(2) + 's';
  $('vis-sens').value = v.sensitivity;
  $('vis-sens-val').textContent = Number(v.sensitivity).toFixed(2) + 'x';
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
  if ($('patch')?.parentElement) $('patch').parentElement.hidden = !!t.audio;
  $('audio').hidden = !t.audio;
  syncVisualControls(t);
  if (t.audio) {
    $('part-info').textContent = t.file + ' · ' + time(t.duration);
    const c = $('preview');
    c.width = Math.min(5000, c.clientWidth * 2);
    c.height = 180;
    waveform(c, assets.get(t.id).buffer, 0, t.duration, t, tone(t));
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
  syncWorldPicker(song.world);
  $('duration').textContent = time(map.duration);
  $('extend').hidden = !extraBars(song);
  $('summary').textContent = map.beats / 4 + ' bars · ' + song.sections.length + ' sections';
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  sectionControls();
  sky.change(song.world);
  syncFlyer();
  syncLyrics();
  arrangement();
  editor(center);
  if (center) rollHead?.((player.current - map.sections[si].sec) / map.spb, true);
}
function sectionControls() {
  const sec = selected();
  $('bars').value = sec.bars;
  $('section-name').value = sec.name;
  $('previous').disabled = si === 0;
  $('next').disabled = si === song.sections.length - 1;
  $('delete-section').disabled = song.sections.length === 1;
  $('section-range').textContent = time(map.sections[si].sec) + ' – ' + time(map.sections[si].end);
  const sw = $('section-world');
  if (sw) {
    const val = sec.world || '';
    if (val && ![...sw.options].some((o) => o.value === val)) sw.add(new Option(val.slice(0, 26), val));
    sw.value = val;
  }
  const sc = $('section-camera');
  if (sc) sc.value = sec.camera || '';
  const st = $('section-trick');
  if (st) st.value = sec.trick || '';
}
function applySectionDirector(sec, { flash = true } = {}) {
  if (!sec) return;
  if (sec.world) {
    sky.change(sec.world, { flash });
    $('world').value = sec.world;
    syncWorldPicker(sec.world);
  }
  if (sec.camera) sky.cameraPreset(sec.camera);
  if (sec.trick) fireFlyerTrick(sec.trick, { manual: false });
}
// Keep the score and flight on the same transport. Updating the active section
// must not seek, replace the ruler during a drag, or rebuild the audio graph.
function followSection(now) {
  const index = map.sections.findIndex((item) => now >= item.sec && now < item.end);
  if (index === -1 || index === si) return;
  si = index;
  ni = -1;
  sectionControls();
  applySectionDirector(selected(), { flash: true });
  hueSync.onSectionChange(si);
  lanes?.highlight();
  if (!track()?.audio && !document.body.classList.contains('expanded')) editor(true);
}
const fmtSkyClock = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
function updateSkyProgress(now) {
  const dur = map?.duration || 0;
  const pct = dur > 0 ? clamp((now / dur) * 100, 0, 100) : 0;
  const fill = $('sky-progress-fill');
  if (fill) fill.style.width = pct.toFixed(2) + '%';
  const bar = $('sky-progress');
  if (bar) bar.setAttribute('aria-valuenow', String(Math.round(pct)));
  const lbl = $('sky-time');
  if (lbl) lbl.textContent = `${fmtSkyClock(now)} / ${fmtSkyClock(dur)}`;
}
const skyProgressEl = $('sky-progress');
if (skyProgressEl) {
  const scrubTo = (clientX) => {
    if (!map?.duration) return;
    const rect = skyProgressEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    seek(ratio * map.duration);
  };
  let scrubbing = false;
  skyProgressEl.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    skyProgressEl.classList.add('scrubbing');
    try {
      skyProgressEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    scrubTo(e.clientX);
  });
  skyProgressEl.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubTo(e.clientX);
  });
  const endScrub = () => {
    if (!scrubbing) return;
    scrubbing = false;
    skyProgressEl.classList.remove('scrubbing');
  };
  skyProgressEl.addEventListener('pointerup', endScrub);
  skyProgressEl.addEventListener('pointercancel', endScrub);
  skyProgressEl.addEventListener('keydown', (e) => {
    if (!map?.duration) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      seek(clamp(player.current + 5, 0, map.duration));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seek(clamp(player.current - 5, 0, map.duration));
    }
  });
}
function frame() {
  const now = player.current,
    clock = player.clock;
  if (player.playing) followSection(now);
  const active = map.sections.find((item) => now >= item.sec && now < item.end);
  $('clock').textContent = time(now);
  updateSkyProgress(now);
  const bar = 1 + Math.floor(now / map.spb / 4);
  $('now').textContent =
    now >= map.duration ? 'End' : active ? active.s.name + ' · Bar ' + bar : 'Audio tail';
  if (!document.body.classList.contains('expanded')) {
    lanes.position(now, player.playing);
    rollHead?.((now - map.sections[si].sec) / map.spb, player.playing);
  }
  const metrics = player.sample();
  $('level').style.width = Math.min(100, metrics.rms * 240) + '%';
  updateLyricOverlay(now);
  stageVideo.tick(now, player.playing);
  sky.draw(clock, player.playing, metrics, song.speed);
  const nowPerf = performance.now();
  hueSync.tick(nowPerf, player.playing, metrics);
  jamMode.tick(nowPerf);
  if (videoRec?.active) {
    videoRec.drawFrame();
    $('rec-time').textContent = 'REC ' + time(videoRec.elapsed);
  }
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
function incoming(project, { confirmReplace = true, persist = true } = {}) {
  if (
    confirmReplace &&
    !confirm(
      'Replace the current project and its local autosave? Use Save copy first to keep a portable backup.',
    )
  )
    return false;
  pause();
  assets.clear();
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
  if (persist) save();
  else {
    pending = false;
    status('Library song');
  }
  jamMode.reloadSong?.();
  return true;
}
$('play').onclick = toggle;
if ($('sky-play')) $('sky-play').onclick = toggle;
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
      const role = guessRole(file.name);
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
        visual: visualPreset(role),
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
$('video-aspect').replaceChildren(...videoAspects.map(([k, label]) => new Option(label, k)));
$('rec-stop').onclick = () => {
  stopVideoRecording();
  if (player.playing) pause();
};
$('export-video').onclick = async () => {
  $('exports').close();
  if (videoRec?.active) stopVideoRecording();
  const range = $('video-range').value;
  const aspect = $('video-aspect').value;
  const showTitle = $('video-title').checked;
  if (range === 'full') {
    pause();
    seek(0);
  }
  if (!player.playing) await toggle();
  if (!player.playing) return;
  try {
    videoRec = createVideoRecorder({
      sourceCanvas: $('scene'),
      audioStream: player.audioStream,
      title: song.title,
      aspect,
      showTitle,
      getLyric: () => currentLyric,
      onDone: (blob, ext) => {
        download(blob, safeName(song.title) + '.' + ext);
        notice('Saved ' + safeName(song.title) + '.' + ext + ' (' + (blob.size / 1048576).toFixed(1) + ' MB)');
      },
      onError: (err) => {
        $('rec-bar').hidden = true;
        notice(err.message || 'Video export failed.');
      },
    });
    $('rec-bar').hidden = false;
    $('rec-time').textContent = 'REC 0:00';
    notice(
      range === 'full'
        ? 'Recording full video + audio… Stops and downloads automatically at song end.'
        : 'Recording video + audio… Click Stop & save video anytime.',
    );
  } catch (err) {
    notice(err.message || 'Could not start video recording.');
  }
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
    if (name === 'stop') {
      $('stop').click();
      return true;
    }
    if (name === 'expand') {
      if (!document.body.classList.contains('expanded')) $('expand').click();
      return true;
    }
    if (name === 'show-editor') {
      if (document.body.classList.contains('expanded')) $('expand').click();
      return true;
    }
    if (name === 'split' || name === 'stacked') {
      if (document.body.classList.contains('expanded')) $('expand').click();
      $(name).click();
      return true;
    }
    if (name === 'auto-pan-on' || name === 'auto-pan-off') {
      const want = name === 'auto-pan-on';
      const isOn = $('auto-pan').getAttribute('aria-pressed') === 'true';
      if (isOn !== want) sky.autoPan();
      return true;
    }
    if (name === 'reset-view') {
      sky.resetCamera();
      return true;
    }
    if (name === 'all-flyers') {
      $('flyer-all').click();
      return true;
    }
    if (name === 'clear-flyers') {
      $('flyer-clear').click();
      return true;
    }
    if (name === 'record-video') {
      if (!videoRec?.active) $('export-video').click();
      return true;
    }
    if (name === 'stop-recording') {
      if (videoRec?.active) {
        stopVideoRecording();
        return true;
      }
      return false;
    }
    if ($(name)?.disabled) return false;
    $(name)?.click();
    return Boolean($(name));
  },
  applyView(v) {
    if (!v || typeof v !== 'object') return [];
    const notes = [];
    if (typeof v.layout === 'string') {
      const l = v.layout.toLowerCase();
      if ((l === 'expanded' || l === 'flight' || l === 'fullscreen') && !document.body.classList.contains('expanded')) {
        $('expand').click();
        notes.push('Expanded flight');
      } else if (l === 'editor' && document.body.classList.contains('expanded')) {
        $('expand').click();
        notes.push('Showing editor');
      } else if (l === 'split' || l === 'stacked') {
        if (document.body.classList.contains('expanded')) $('expand').click();
        $(l).click();
        notes.push(l === 'split' ? 'Split view' : 'Stacked view');
      }
    }
    if (typeof v.autoPan === 'boolean') {
      const isOn = $('auto-pan').getAttribute('aria-pressed') === 'true';
      if (isOn !== v.autoPan) sky.autoPan();
      notes.push(v.autoPan ? 'Auto pan on' : 'Auto pan off');
    }
    if (v.resetView === true) {
      sky.resetCamera();
      notes.push('Camera reset');
    }
    if (typeof v.aspect === 'string' && ['16:9', '9:16', '1:1'].includes(v.aspect)) {
      $('video-aspect').value = v.aspect;
    }
    if (v.recordVideo === 'start' && !videoRec?.active) {
      $('export-video').click();
      notes.push('Recording video');
    } else if (v.recordVideo === 'stop' && videoRec?.active) {
      stopVideoRecording();
      notes.push('Stopped video recording');
    }
    return notes;
  },
  change(fn, mix) {
    let result = [];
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
        if (!next.flyer && song.flyer) next.flyer = structuredClone(song.flyer);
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
function setWorldMenuOpen(open) {
  const menu = $('worlds');
  const trigger = $('world-picker-btn');
  if (!menu || !trigger) return;
  menu.hidden = !open;
  trigger.setAttribute('aria-expanded', String(!!open));
}
function matchWorldVisual(text) {
  const exact = presets.find(([, prompt]) => prompt === text);
  if (exact) return { label: exact[0], thumb: worldThumbs[exact[0]] || '' };
  const d = describe(text || '');
  const key = d.prismHighway
    ? 'Prism Highway'
    : d.beachFlyover
      ? 'Beach Flyover'
      : d.volcano
        ? 'Volcano'
        : d.auroraLagoon
          ? 'Aurora Lagoon'
          : d.cyberGrid
            ? 'Cyberpunk'
            : d.cloudPalace
              ? 'Cloud Palace'
              : d.city
                ? 'City'
                : d.farm
                  ? 'Farm'
                  : d.canyon
                    ? 'Canyon'
                    : 'River';
  const shortLabel = d.label ? d.label.split(' · ').slice(0, 2).join(' · ') : key;
  return { label: shortLabel, thumb: worldThumbs[key] || '' };
}
function syncWorldPicker(worldText) {
  const menu = $('worlds');
  if (menu) {
    for (const b of menu.children) {
      const on = b.title === worldText;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-selected', String(on));
    }
  }
  const { label, thumb } = matchWorldVisual(worldText);
  const lbl = $('world-picker-label');
  const img = $('world-picker-thumb');
  if (lbl) lbl.textContent = label;
  if (img && thumb) img.src = thumb;
}
for (const [name, text] of presets) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'world-opt';
  b.setAttribute('role', 'option');
  b.setAttribute('aria-pressed', 'false');
  b.setAttribute('aria-selected', 'false');
  b.title = text;
  const img = document.createElement('img');
  img.className = 'world-thumb';
  img.alt = '';
  img.width = 68;
  img.height = 40;
  if (worldThumbs[name]) img.src = worldThumbs[name];
  const meta = document.createElement('span');
  meta.className = 'world-opt-text';
  const titleEl = document.createElement('span');
  titleEl.className = 'world-opt-name';
  titleEl.textContent = name;
  const subEl = document.createElement('span');
  subEl.className = 'world-opt-sub';
  subEl.textContent = worldMeta[name] || '';
  meta.append(titleEl, subEl);
  b.append(img, meta);
  b.onclick = () => {
    setWorldMenuOpen(false);
    if (song.world !== text) change(() => (song.world = text), { mix: true });
  };
  $('worlds').append(b);
}
$('world-picker-btn')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setWorldMenuOpen($('worlds').hidden);
});
document.addEventListener('pointerdown', (e) => {
  if (!$('worlds').hidden && !e.target.closest('#world-picker')) setWorldMenuOpen(false);
});
if ($('section-world')) {
  $('section-world').replaceChildren(
    new Option('Default world', ''),
    ...presets.map(([label, text]) => new Option(label, text)),
  );
  $('section-world').onchange = (e) => {
    const v = e.target.value;
    change(
      () => {
        if (v) song.sections[si].world = v;
        else delete song.sections[si].world;
      },
      { mix: true },
    );
    if (v) sky.change(v, { flash: true });
  };
}
if ($('section-camera')) {
  $('section-camera').replaceChildren(...cameraPresets.map(([k, label]) => new Option(label, k)));
  $('section-camera').onchange = (e) => {
    const v = e.target.value;
    change(
      () => {
        if (v) song.sections[si].camera = v;
        else delete song.sections[si].camera;
      },
      { mix: true },
    );
    if (v) sky.cameraPreset(v);
  };
}
if ($('section-trick')) {
  $('section-trick').replaceChildren(...stuntPresets.map(([k, label]) => new Option(label, k)));
  $('section-trick').onchange = (e) => {
    const v = e.target.value;
    change(
      () => {
        if (v) song.sections[si].trick = v;
        else delete song.sections[si].trick;
      },
      { mix: true },
    );
    if (v) fireFlyerTrick(v, { manual: true });
  };
}
$('world-form').onsubmit = (e) => {
  e.preventDefault();
  change(() => (song.world = $('world').value.trim() || song.world), { mix: true });
  $('world').blur();
};
$('lyrics-style').replaceChildren(...lyricStyles.map(([k, name]) => new Option(name, k)));
$('lyrics-size').replaceChildren(...lyricSizes.map(([k, name]) => new Option(name, k)));
$('lyrics-pos').replaceChildren(...lyricPositions.map(([k, name]) => new Option(name, k)));
function setLyrics(patch) {
  change(
    () => {
      song.lyrics = { ...resolveLyrics(song), ...patch };
    },
    { mix: true },
  );
}
function syncSkyOverlayBounds() {
  const skyEl = $('sky');
  if (!skyEl) return;
  const skyRect = skyEl.getBoundingClientRect();
  let highestBottomCtrl = skyRect.bottom;
  skyEl.querySelectorAll('.sky-controls, .sky-controls > *').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.top < highestBottomCtrl) highestBottomCtrl = r.top;
  });
  const bottomInset = Math.max(0, Math.round(skyRect.bottom - highestBottomCtrl));
  if (bottomInset > 0) skyEl.style.setProperty('--sky-controls-h', bottomInset + 'px');

  let lowestTopCtrl = skyRect.top;
  skyEl.querySelectorAll('#world-picker-btn, #land.webgl-error, #rec-bar').forEach((el) => {
    if (el.hidden) return;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.bottom > lowestTopCtrl) lowestTopCtrl = r.bottom;
  });
  const topInset = Math.max(0, Math.round(lowestTopCtrl - skyRect.top));
  if (topInset > 0) skyEl.style.setProperty('--sky-top-h', topInset + 'px');
}
if (typeof ResizeObserver !== 'undefined') {
  const skyRo = new ResizeObserver(syncSkyOverlayBounds);
  const skyEl = $('sky');
  if (skyEl) {
    skyRo.observe(skyEl);
    skyEl.querySelectorAll('.sky-controls, .sky-controls > *, #world-picker-btn').forEach((el) => skyRo.observe(el));
  }
}
window.addEventListener('resize', syncSkyOverlayBounds);

function syncLyrics() {
  syncSkyOverlayBounds();
  const l = resolveLyrics(song);
  lyricCues = parseLyrics(l.text, map?.duration || 165);
  const has = l.show && lyricCues.length > 0;
  $('lyrics-btn').classList.toggle('active', has);
  $('lyrics-show').checked = l.show;
  $('lyrics-style').value = l.style;
  $('lyrics-size').value = l.size;
  $('lyrics-pos').value = l.position;
  $('lyrics-offset').value = l.offset;
  $('lyrics-offset-val').textContent = (l.offset > 0 ? '+' : '') + Number(l.offset).toFixed(2) + 's';
  if (document.activeElement !== $('lyrics-text')) $('lyrics-text').value = l.text;
  const stage = $('lyric-stage');
  stage.className = `lyric-stage pos-${l.position} size-${l.size} style-${l.style}`;
  updateLyricOverlay(player.current);
}
function updateLyricOverlay(now) {
  const l = resolveLyrics(song);
  const stage = $('lyric-stage');
  if (!l.show || !lyricCues.length) {
    currentLyric = null;
    stage.hidden = true;
    return;
  }
  const hit = activeLyric(lyricCues, now, l.offset);
  if (!hit?.text) {
    const first = lyricCues.find((c) => c.text);
    if (!player.playing && first && now <= first.start) {
      currentLyric = null;
      stage.hidden = false;
      if ($('lyric-main').textContent !== first.text) $('lyric-main').textContent = first.text;
      if ($('lyric-next').textContent !== 'Lyrics synced · press Play') $('lyric-next').textContent = 'Lyrics synced · press Play';
      return;
    }
    currentLyric = null;
    stage.hidden = true;
    return;
  }
  currentLyric = { ...hit, style: l.style, size: l.size, position: l.position };
  stage.hidden = false;
  const mainEl = $('lyric-main');
  if (l.style === 'karaoke' && hit.words?.length) {
    const key = hit.text;
    if (mainEl.dataset.key !== key) {
      mainEl.dataset.key = key;
      mainEl.replaceChildren(
        ...hit.words.map((w) => {
          const span = document.createElement('span');
          span.className = 'lyric-word';
          span.textContent = w.text;
          return span;
        }),
      );
    }
    const spans = mainEl.children;
    for (let i = 0; i < spans.length; i++) {
      spans[i].classList.toggle('done', i < hit.wordIndex);
      spans[i].classList.toggle('active', i === hit.wordIndex);
    }
  } else {
    if (mainEl.dataset.key) delete mainEl.dataset.key;
    if (mainEl.textContent !== hit.text) mainEl.textContent = hit.text;
  }
  if ($('lyric-next').textContent !== (hit.next || '')) $('lyric-next').textContent = hit.next || '';
}
$('lyrics-btn').onclick = () => {
  syncLyrics();
  $('lyrics-dialog').showModal();
};
$('lyrics-show').onchange = (e) => setLyrics({ show: e.target.checked });
$('lyrics-style').onchange = (e) => setLyrics({ style: e.target.value });
$('lyrics-size').onchange = (e) => setLyrics({ size: e.target.value });
$('lyrics-pos').onchange = (e) => setLyrics({ position: e.target.value });
$('lyrics-offset').oninput = (e) => {
  const n = Number(e.target.value);
  $('lyrics-offset-val').textContent = (n > 0 ? '+' : '') + n.toFixed(2) + 's';
  song.lyrics = { ...resolveLyrics(song), offset: n };
  updateLyricOverlay(player.current);
};
$('lyrics-offset').onchange = (e) => setLyrics({ offset: Number(e.target.value) });
$('lyrics-apply').onclick = () => {
  const text = $('lyrics-text').value.trim();
  setLyrics({ text, show: !!text });
  $('lyrics-dialog').close();
};
$('lyrics-clear').onclick = () => {
  $('lyrics-text').value = '';
  setLyrics({ text: '', show: false });
};
$('flyer-formation').replaceChildren(...flyerFormations.map(([k, name]) => new Option(name, k)));
$('flyer-trail').replaceChildren(...flyerTrails.map(([k, name]) => new Option(name, k)));
const allPresetPrompts = flyerPresets.filter(([, p]) => !!p).map(([, p]) => p);
const presetSet = new Set(allPresetPrompts);
function setFlyer(patch) {
  change(
    () => {
      const cur = resolveFlyer(song);
      const next = { ...cur, ...patch };
      if (patch.prompts !== undefined) {
        next.prompts = patch.prompts.slice(0, 24);
        next.prompt = next.prompts[0] || '';
      } else if (patch.prompt !== undefined) {
        next.prompts = patch.prompt ? [patch.prompt] : [];
      }
      song.flyer = next;
    },
    { mix: true },
  );
}
function syncFlyer() {
  const f = resolveFlyer(song);
  sky.flyer(f);
  const count = f.prompts.length;
  $('flyer-btn').classList.toggle('active', count > 0);
  $('flyer-btn').textContent = count === 0 ? 'Flyer' : count === 1 ? 'Flyer (1)' : 'Flyers (' + count + ')';
  $('flyer-count').textContent =
    count === 0
      ? 'Select one, many, or all flyers to soar together.'
      : count === allPresetPrompts.length && f.prompts.every((p) => presetSet.has(p))
        ? 'All ' + count + ' flyers active in formation'
        : count + (count === 1 ? ' flyer active' : ' flyers active in formation');
  $('flyer-formation').value = f.formation;
  $('flyer-trail').value = f.trail;
  $('flyer-scale').value = f.scale;
  $('flyer-scale-val').textContent = Number(f.scale).toFixed(2) + 'x';
  if ($('flyer-autostunts')) $('flyer-autostunts').checked = f.autoStunts !== false;
  for (const b of $('flyer-presets').children) {
    const p = b.dataset.prompt;
    b.setAttribute('aria-pressed', p ? f.prompts.includes(p) : count === 0);
  }
  const customs = f.prompts.filter((p) => !presetSet.has(p));
  const customWrap = $('flyer-custom-list');
  customWrap.hidden = !customs.length;
  customWrap.replaceChildren(
    ...customs.map((p) => {
      const chip = btn(p + ' ×', () => setFlyer({ prompts: f.prompts.filter((x) => x !== p) }), 'flyer-custom-chip');
      chip.title = 'Remove ' + p;
      return chip;
    }),
  );
}
for (const [name, prompt] of flyerPresets) {
  if (!prompt) continue;
  const b = btn(name, () => {
    const list = resolveFlyer(song).prompts;
    const next = list.includes(prompt) ? list.filter((p) => p !== prompt) : [...list, prompt];
    setFlyer({ prompts: next });
  });
  b.dataset.prompt = prompt;
  $('flyer-presets').append(b);
}
$('flyer-all').onclick = () => {
  const cur = resolveFlyer(song).prompts;
  const extras = cur.filter((p) => !presetSet.has(p));
  setFlyer({ prompts: [...allPresetPrompts, ...extras].slice(0, 24) });
};
$('flyer-clear').onclick = () => setFlyer({ prompts: [] });
$('flyer-btn').onclick = () => {
  syncFlyer();
  $('flyer-dialog').showModal();
};
$('reset-view').onclick = () => sky.resetCamera();
$('auto-pan').onclick = () => sky.autoPan();
if ($('quality-btn'))
  $('quality-btn').onclick = () => {
    const mode = sky.setQuality();
    notice(mode === 'cinematic' ? 'Cinematic PBR graphics enabled' : 'Classic fast graphics mode enabled');
  };
$('flyer-autopan').onchange = (e) => sky.autoPan(e.target.checked);
if ($('flyer-autostunts')) $('flyer-autostunts').onchange = (e) => setFlyer({ autoStunts: e.target.checked });

// Live Trick Bar buttons + glowing active feedback
let trickTimer = null;
function fireFlyerTrick(kind, { manual = true } = {}) {
  const active = sky.triggerStunt(kind, { manual });
  if (!active) return null;
  const bar = $('trick-bar');
  if (bar) {
    for (const b of bar.children) b.classList.toggle('active', b.dataset.stunt === active.id);
    clearTimeout(trickTimer);
    trickTimer = setTimeout(() => {
      for (const b of bar.children) b.classList.remove('active');
    }, Math.round(active.duration * 1000));
  }
  return active;
}
if ($('trick-bar')) {
  const bar = $('trick-bar');
  bar.replaceChildren(
    ...flyerStunts.map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'trick-pill' + (s.group === 'power' ? ' trick-power' : s.group === 'squad' ? ' trick-squad' : '');
      b.dataset.stunt = s.id;
      b.title = `${s.label} (Key ${s.key})`;
      const k = document.createElement('kbd');
      k.textContent = s.key;
      const lbl = document.createElement('span');
      lbl.textContent = s.short;
      b.append(k, lbl);
      b.onclick = () => fireFlyerTrick(s.id, { manual: true });
      return b;
    }),
  );
}
$('flyer-form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('flyer-prompt').value.trim();
  if (!text) return;
  const list = resolveFlyer(song).prompts;
  if (!list.includes(text)) setFlyer({ prompts: [...list, text] });
  $('flyer-prompt').value = '';
};
$('flyer-formation').onchange = (e) => setFlyer({ formation: e.target.value });
$('flyer-trail').onchange = (e) => setFlyer({ trail: e.target.value });
$('flyer-scale').oninput = (e) => {
  const scale = Number(e.target.value);
  $('flyer-scale-val').textContent = scale.toFixed(2) + 'x';
  sky.flyer({ ...resolveFlyer(song), scale });
};
$('flyer-scale').onchange = (e) => setFlyer({ scale: Number(e.target.value) });
$('flight').onclick = () => $('expand').click();
$('expand').onclick = () => {
  const on = document.body.classList.toggle('expanded');
  $('expand').textContent = on ? 'Show editor' : 'Expand';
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
$('vis-role').replaceChildren(...visualRoles.map(([k, name]) => new Option(name, k)));
$('vis-shape').replaceChildren(...visualShapes.map(([k, name]) => new Option(name, k)));
$('vis-lane').replaceChildren(...visualLanes.map(([k, name]) => new Option(name, k)));
$('vis-height').replaceChildren(...visualHeights.map(([k, name]) => new Option(name, k)));
$('vis-react').replaceChildren(...visualReacts.map(([k, name]) => new Option(name, k)));
function setVisual(patch, { replace = false } = {}) {
  change(
    () => {
      const t = track();
      t.visual = replace ? { ...patch } : { ...resolveVisual(t), ...patch };
    },
    { mix: true },
  );
}
function livePreview(patch) {
  const t = track();
  if (!t) return;
  const next = { ...resolveVisual(t), ...patch };
  player.previewVisual(t.id, next);
  if (patch.color !== undefined) {
    const col = next.color || hues[next.role] || hues.lead;
    $('editor').style.setProperty('--tone', col);
  }
}
$('vis-toggle').onclick = () => {
  synthVisualsOpen = !synthVisualsOpen;
  if (track()) syncVisualControls(track());
};
$('vis-deep-toggle').onclick = () => {
  deepVisualsOpen = !deepVisualsOpen;
  if (track()) syncVisualControls(track());
};
$('vis-role').onchange = (e) => setVisual(visualPreset(e.target.value), { replace: true });
$('vis-color').oninput = (e) => livePreview({ color: e.target.value });
$('vis-color').onchange = (e) => setVisual({ color: e.target.value });
$('vis-shape').onchange = (e) => setVisual({ shape: e.target.value });
$('vis-lane').onchange = (e) => setVisual({ lane: e.target.value });
$('vis-height').onchange = (e) => setVisual({ height: e.target.value });
$('vis-react').onchange = (e) => setVisual({ react: e.target.value });
$('vis-reset').onclick = () => {
  const t = track();
  if (!t) return;
  if (t.audio) setVisual(visualPreset(resolveVisual(t).role), { replace: true });
  else change(() => delete t.visual, { mix: true });
};
for (const [id, key, valId, fmt, extra] of [
  ['vis-x', 'x', 'vis-x-val', (n) => (n > 0 ? '+' : '') + n.toFixed(1), { lane: 'custom' }],
  ['vis-y', 'y', 'vis-y-val', (n) => (n > 0 ? '+' : '') + n.toFixed(1), { height: 'custom' }],
  ['vis-dist', 'distance', 'vis-dist-val', (n) => String(Math.round(n)), {}],
  ['vis-spread', 'spread', 'vis-spread-val', (n) => n.toFixed(2), {}],
  ['vis-size', 'size', 'vis-size-val', (n) => n.toFixed(2), {}],
  ['vis-drift', 'drift', 'vis-drift-val', (n) => n.toFixed(2), {}],
  ['vis-rate', 'rate', 'vis-rate-val', (n) => n.toFixed(2) + 's', {}],
  ['vis-sens', 'sensitivity', 'vis-sens-val', (n) => n.toFixed(2) + 'x', {}],
]) {
  $(id).oninput = (e) => {
    const n = Number(e.target.value);
    $(valId).textContent = fmt(n);
    if (extra.lane) $('vis-lane').value = extra.lane;
    if (extra.height) $('vis-height').value = extra.height;
    livePreview({ ...extra, [key]: n });
  };
  $(id).onchange = (e) => setVisual({ ...extra, [key]: Number(e.target.value) });
}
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
  if (jamMode.active || busy || document.querySelector('dialog[open]') || e.target.closest('input,select,textarea')) return;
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
  if (e.key === 'Escape' && $('worlds') && !$('worlds').hidden) {
    e.preventDefault();
    setWorldMenuOpen(false);
    $('world-picker-btn')?.focus();
    return;
  }
  if (e.key.toLowerCase() === 'f' || (e.key === 'Escape' && document.body.classList.contains('expanded')))
    $('expand').click();
  if (e.key.toLowerCase() === 'r') sky.resetCamera();
  if (e.key.toLowerCase() === 'o') sky.autoPan();
  if (e.key.toLowerCase() === 'g') {
    const mode = sky.setQuality();
    notice(mode === 'cinematic' ? 'Cinematic PBR graphics enabled' : 'Classic fast graphics mode enabled');
  }
  if (stuntByKey[e.key] && !$('trick-bar')?.hidden) {
    e.preventDefault();
    fireFlyerTrick(stuntByKey[e.key].id, { manual: true });
    return;
  }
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
hueSync.wire();
stageVideo.wire();
jamMode.wire();

// 1-click Local Songs Switcher (populated when server sets SOUNDFLIGHT_FLIGHTS_DIR)
let localFlights = [];
let activeLocalFlight = '';
const localFlightKey = 'soundflight-active-local-flight-v1';

function syncLocalFlightSelection() {
  const pills = $('flight-pills');
  if (pills) {
    for (const btnEl of pills.children) {
      btnEl.setAttribute('aria-pressed', String(btnEl.dataset.file === activeLocalFlight));
    }
  }
  const sel = $('jam-song-select');
  if (sel && activeLocalFlight && [...sel.options].some((o) => o.value === activeLocalFlight)) {
    sel.value = activeLocalFlight;
  }
}

async function loadLocalFlight(item) {
  if (!item || busy) return;
  await task(`Loading ${item.label}…`, async () => {
    // Release previous song's decoded PCM & video buffers before decoding the next song to halve peak RAM.
    pause();
    stageVideo.clear();
    undo.length = redo.length = 0;
    assets.clear();
    const res = await fetch(item.url.replace(/^\//, './'), { cache: 'no-store' });
    if (!res.ok) throw Error(`Could not load ${item.label} (HTTP ${res.status}).`);
    const blob = await res.blob();
    const project = await openSong(blob);
    incoming(project, { confirmReplace: false, persist: false });
    activeLocalFlight = item.unlisted ? '' : item.file;
    try {
      if (activeLocalFlight) sessionStorage.setItem(localFlightKey, activeLocalFlight);
    } catch {
      /* ignore */
    }
    syncLocalFlightSelection();
    if (item.videoUrl) {
      stageVideo.loadUrl(item.videoUrl.replace(/^\//, './'), item.videoName || item.label, null);
      if (jamMode.active) stageVideo.setMode('backdrop');
    } else {
      stageVideo.clear();
    }
    notice(`Loaded ${song.title || item.label}${item.videoUrl ? ' (with synced video)' : ''}`);
  });
}

async function initLocalFlights() {
  try {
    const res = await fetch('./api/local-flights', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    localFlights = Array.isArray(data.flights) ? data.flights : [];
    if (!localFlights.length) return;

    document.body.classList.add('has-flights');
    const bar = $('flight-bar');
    const pills = $('flight-pills');
    const jamWrap = $('jam-song-wrap');
    const jamSel = $('jam-song-select');

    if (bar && pills) {
      bar.hidden = false;
      pills.replaceChildren(
        ...localFlights.map((item) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'flight-pill';
          b.dataset.file = item.file;
          b.setAttribute('aria-pressed', 'false');
          const mb = (item.size / (1024 * 1024)).toFixed(1);
          b.title = `${item.label} (${mb} MB${item.videoUrl ? ' · synced video ready' : ''})`;
          const txt = document.createElement('span');
          txt.textContent = item.label;
          b.append(txt);
          if (item.videoUrl) {
            const tag = document.createElement('span');
            tag.className = 'flight-pill-tag';
            tag.textContent = 'Video';
            b.append(tag);
          }
          b.onclick = () => loadLocalFlight(item);
          return b;
        }),
      );
    }

    if (jamWrap && jamSel) {
      jamWrap.hidden = false;
      jamSel.replaceChildren(
        ...localFlights.map((item) => new Option(item.label + (item.videoUrl ? ' (Video)' : ''), item.file)),
      );
      jamSel.onchange = () => {
        const picked = localFlights.find((f) => f.file === jamSel.value);
        if (picked) loadLocalFlight(picked);
      };
    }

    // Load directly from ?flight=<slug-or-file> (supports unlisted songs hidden from the public list!)
    const qp = new URLSearchParams(location.search);
    const qFlight = (qp.get('flight') || qp.get('song') || '').trim();
    if (qFlight) {
      const qNorm = qFlight.replace(/\.flight$/i, '').toLowerCase();
      let target = localFlights.find(
        (f) => f.file.toLowerCase() === qFlight.toLowerCase() || f.id === qNorm,
      );
      if (!target) {
        try {
          const mres = await fetch('./api/local-flight-meta?file=' + encodeURIComponent(qFlight), { cache: 'no-store' });
          if (mres.ok) target = await mres.json();
        } catch {
          /* ignore */
        }
      }
      if (target) {
        await loadLocalFlight(target);
        return;
      }
    }

    // Highlight matching song if already loaded in IndexedDB autosave
    const savedFile = (() => {
      try {
        return sessionStorage.getItem(localFlightKey) || '';
      } catch {
        return '';
      }
    })();
    const titleNorm = (song.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const matched =
      localFlights.find((f) => f.file === savedFile) ||
      localFlights.find((f) => f.label.toLowerCase().replace(/[^a-z0-9]+/g, '') === titleNorm);
    if (matched) {
      activeLocalFlight = matched.file;
      syncLocalFlightSelection();
    }
    reflow();
  } catch {
    /* Optional local songs bar unavailable */
  }
}

initLocalFlights();
frame();
