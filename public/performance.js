// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
// Project the editable grid onto a shallow perspective plane. Use the same
// transform for rendering and pointer hit testing, including on touch devices.
export function gridX(beat, row, length) {
  return 0.5 + (beat / length - 0.5) * (0.8 + 0.18 * row);
}

export function gridBeat(x, row, length) {
  return length * (0.5 + (x - 0.5) / (0.8 + 0.18 * row));
}

export function moveNote(note, delta, semitones, beats) {
  return {
    ...note,
    startBeat: Math.max(0, Math.min(beats - note.durationBeats, note.startBeat + delta)),
    midi: Math.max(0, Math.min(127, note.midi + semitones)),
  };
}

export function initPerformance(audio, send, getState, updateStatus) {
  const el = id => document.getElementById(id);
  const panel = el('performance'), toggle = el('btn-perform');
  const canvas = el('performance-score'), ctx = canvas.getContext('2d');
  const track = el('performance-track'), fx = el('performance-fx'), cue = el('performance-cue');
  const status = el('performance-status');
  let animation;
  let beats = 16, rows = 16, high = 72, notes = [], drag = null;
  const tool = (name, args) => send({ type: 'direct_tool', tool: name, args });
  const rowOf = n => (high - n.midi + 0.5) / rows;

  function sync() {
    const state = getState();
    if (!state || panel.hidden) return;
    const selected = track.value;
    const tracks = Object.values(state.tracks).filter(t => t.notes?.length);
    track.replaceChildren(...tracks.map(t => new Option(t.name + ' · ' + t.notes.length, t.name)));
    if (tracks.some(t => t.name === selected)) track.value = selected;
    const next = state.tracks[track.value]?.notes || [];
    // Never replace a newer arrangement with a stale pointer gesture.
    if (drag && (track.value !== drag.track || state.bars * 4 !== beats ||
        JSON.stringify(notes) !== JSON.stringify(next))) drag = null;
    notes = next;
    beats = state.bars * 4;
    cue.max = beats - 0.25;
    const pitches = notes.map(n => n.midi);
    high = notes.length ? Math.max(...pitches) + 3 : 72;
    rows = Math.max(12, high - Math.min(...pitches) + 4);
    el('clean-mix').disabled = !Object.keys(state.tracks).length;
    fx.disabled = !state.tracks.vocals || !audio.vocalBuffer;
    fx.value = state.tracks.vocals?.fx?.vocalMode || 'dry';
  }

  function draw() {
    if (panel.hidden) return;
    animation = requestAnimationFrame(draw);
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    const beat = audio.transportBeat();
    if (!cue.matches(':active')) cue.value = beat;
    el('performance-position').textContent = 'BAR ' + (Math.floor(beat / 4) + 1) + ' / ' + beats / 4;
    const line = (a, b, y, z, color) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(w * gridX(a, y, beats), h * y);
      ctx.lineTo(w * gridX(b, z, beats), h * z);
      ctx.stroke();
    };
    for (let i = 0; i <= beats; i++) line(i, i, 0, 1, i % 4 ? '#adbbff25' : '#acefff83');
    for (let i = 0; i <= rows; i++) line(0, beats, i / rows, i / rows, '#adbbff1a');
    if (!notes.length) {
      ctx.fillStyle = '#dcefff';
      ctx.textAlign = 'center';
      ctx.font = 14 * scale + 'px system-ui';
      ctx.fillText('Type or click “We want some chords” to start', w / 2, h / 2);
    }
    notes.forEach((original, index) => {
      const n = drag?.index === index ? drag.preview : original;
      const row = rowOf(n), x = gridX(n.startBeat, row, beats) * w;
      const width = Math.max(3, gridX(n.startBeat + n.durationBeats, row, beats) * w - x - 2);
      const height = Math.max(3, h / rows * 0.72);
      const active = beat >= n.startBeat && beat < n.startBeat + n.durationBeats;
      ctx.fillStyle = '#673be9';
      ctx.fillRect(x, row * h - height / 2 + 3, width, height);
      ctx.fillStyle = drag?.index === index ? '#ff89d2' : active ? '#fff5ab' : '#54ebed';
      ctx.globalAlpha = 0.55 + 0.45 * n.velocity;
      ctx.fillRect(x, row * h - height / 2, width, height);
      ctx.globalAlpha = 1;
    });
    line(beat, beat, 0, 1, '#fff7b1');
  }

  function point(e) {
    const box = canvas.getBoundingClientRect();
    const row = (e.clientY - box.top) / box.height;
    return { row, beat: gridBeat((e.clientX - box.left) / box.width, row, beats) };
  }

  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    const { beat, row } = point(e);
    const index = notes.findLastIndex(n => Math.abs(row - rowOf(n)) * rows <= 0.5 &&
      beat >= n.startBeat && beat <= n.startBeat + n.durationBeats);
    if (index < 0) return audio.cueBeat(beat);
    canvas.setPointerCapture(e.pointerId);
    drag = { index, row, beat, preview: notes[index], track: track.value };
  };
  canvas.onpointermove = e => {
    if (!drag || !e.isPrimary) return;
    const { beat, row } = point(e);
    drag.preview = moveNote(notes[drag.index], Math.round((beat - drag.beat) * 4) / 4,
      Math.round((drag.row - row) * rows), beats);
    status.textContent = 'MIDI ' + drag.preview.midi + ' · Beat ' + (drag.preview.startBeat + 1).toFixed(2);
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onpointerup = e => {
    if (!drag || !e.isPrimary) return;
    const { index, preview } = drag;
    drag = null;
    if (preview.midi !== notes[index].midi || preview.startBeat !== notes[index].startBeat) {
      tool('compose_edit_notes', { track: track.value, notes: notes.map((n, i) => i === index ? preview : n) });
    }
  };
  function enable(on) {
    if (on === !panel.hidden) return;
    panel.hidden = !on;
    document.body.classList.toggle('performing', on);
    toggle.setAttribute('aria-pressed', String(on));
    if (on) { sync(); draw(); }
    else cancelAnimationFrame(animation);
    updateStatus();
  }
  toggle.onclick = () => enable(panel.hidden);
  cue.oninput = () => audio.cueBeat(Number(cue.value));
  track.onchange = sync;
  fx.onchange = () => tool('compose_set_patch', { track: 'vocals', fx: { vocalMode: fx.value } });
  el('clean-mix').onclick = () => {
    tool('compose_clean_mix', {});
    status.textContent = 'Clean mix · Undo to compare';
  };
  audio.onVocalEffect = message => { status.textContent = message; };
  return { enable, sync, get enabled() { return !panel.hidden; } };
}
