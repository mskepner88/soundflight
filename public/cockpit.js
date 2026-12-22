// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { createWorld, hues } from './flight.js';
import { describe, initialWorld } from './landscape.js';

const el = (id) => document.getElementById(id);
export function cockpit({ visualizer, audio, leaveStudio, unlock, send, projection, refreshStatus }) {
  const info = el('info'),
    modal = el('setup-modal');
  const worldInput = el('world-input'),
    sound = el('sound-input'),
    features = el('features');
  const button = el('flight-play'),
    speed = el('speed'),
    voices = el('voices'),
    feedback = el('feedback');
  const ctx = el('scope').getContext('2d');
  let world,
    terrain,
    mode = 'flight',
    timer,
    last = performance.now(),
    lastState;
  const indicators = new Map();
  function message(text) {
    feedback.textContent = text;
    clearTimeout(timer);
    if (text) timer = setTimeout(() => (feedback.textContent = ''), 7500);
  }
  function switchMode(value) {
    mode = value;
    el('view-flight').setAttribute('aria-pressed', mode === 'flight');
    el('view-tunnel').setAttribute('aria-pressed', mode === 'tunnel');
    document.body.dataset.view = mode;

    if (value === 'flight' && !world && visualizer) {
      try {
        world = createWorld(visualizer.renderer, terrain);
      } catch (e) {
        console.error(e);
        message('Flight unavailable. Showing tunnel.');
        switchMode('tunnel');
      }
    }
    last = performance.now();
  }
  function fly() {
    message('');
    const text = worldInput.value.trim() || initialWorld;
    if (terrain?.text !== text) {
      terrain = describe(text);
      world?.dispose();
      world = null;
      features.textContent = 'Procedural · ' + terrain.label;
      try {
        localStorage.setItem('soundflight-review2.world', text);
      } catch {}
    }
    switchMode('flight');
    if (terrain.fallback)
      message('Unrecognized terrain. Showing seeded hills. Select Procedural for supported words.');
  }
  worldInput.value = initialWorld;
  try {
    worldInput.value = localStorage.getItem('soundflight-review2.world') || initialWorld;
  } catch {}
  fly();
  if (!visualizer) {
    features.textContent = 'WebGL 2 unavailable · Audio controls still work';
    for (const id of ['focus', 'view-flight', 'view-tunnel']) el(id).disabled = true;
    el('world-form').hidden = true;
  }
  el('world-form').onsubmit = (e) => {
    e.preventDefault();
    fly();
    worldInput.blur();
  };
  el('sound-form').onsubmit = async (e) => {
    e.preventDefault();
    const transcript = sound.value.trim();
    if (!transcript) return;
    await unlock();
    send({ type: 'voice_prompt', transcript, source: 'flight' });
    sound.select();
  };
  el('view-flight').onclick = () => switchMode('flight');
  el('view-tunnel').onclick = () => switchMode('tunnel');
  el('focus').onclick = el('show-controls').onclick = projection;
  features.onclick = () => info.showModal();
  el('studio-open').onclick = () => {
    document.body.classList.remove('flying');
    window.dispatchEvent(new Event('resize'));
  };
  el('back-flight').onclick = () => {
    leaveStudio();
    document.body.classList.add('flying');
  };
  el('undo-flight').onclick = () => el('btn-undo').click();
  button.onclick = () => el('btn-play').click();
  function pick() {
    modal.classList.remove('hidden');
    modal.showModal();
  }
  modal.onclose = () => modal.classList.add('hidden');
  el('composer-open').onclick = el('btn-setup').onclick = pick;
  speed.oninput = () => (el('rate').value = Number(speed.value).toFixed(1) + '×');

  function sync(state) {
    button.disabled = !state;
    el('compose').disabled = !state || el('compose').hasAttribute('aria-busy');
    if (!state) {
      el('compose').removeAttribute('aria-busy');
      el('compose').textContent = 'Compose';
      message('Reconnecting to local studio…');
      return;
    }
    lastState = state;
    const playing = state.playing && audio.ctx?.state === 'running';
    button.classList.toggle('playing', !!playing);
    button.setAttribute('aria-label', playing ? 'Pause music' : 'Play music');
    el('music-title').textContent = (state.style === 'lofi' ? 'Lo-fi' : state.style) + ' · ' + state.session;
    el('music-meta').textContent = state.bpm + ' BPM  ·  ' + state.bars + ' bars';
    el('undo-flight').disabled = !state.history?.canUndo;
    const tracks = Object.values(state.tracks),
      solo = tracks.some((t) => t.solo);
    voices.replaceChildren();
    indicators.clear();
    for (const tr of tracks) {
      const b = document.createElement('button'),
        tag = document.createElement('b');
      b.style.setProperty('--tone', hues[tr.role] || hues.lead);
      const active = !tr.muted && (!solo || tr.solo) && tr.gain !== 0;
      b.setAttribute('aria-pressed', active);
      b.dataset.track = tr.name;
      const name =
        tr.role === 'drums'
          ? 'Drums'
          : tr.role === 'vocals'
            ? 'Voice'
            : tr.inst.replaceAll('_', ' ').replace('fm ', '').replace('sparkle ', '');
      tag.textContent = '··';
      b.append(document.createElement('i'), name, tag);
      b.title =
        (tr.muted ? 'Unmute ' : 'Mute ') + tr.name + (solo && !tr.solo ? ' · Another track is solo' : '');
      b.onclick = () =>
        send({ type: 'direct_tool', tool: 'compose_set_patch', args: { track: tr.name, muted: !tr.muted } });
      indicators.set(tr.name, { b, tag, until: 0 });
      voices.append(b);
    }
  }
  function note(event, now) {
    const { track, note } = event;
    if (mode === 'flight' && world) world.note(event);
    else visualizer?.spawnNoteBlock(track, note);
    const item = indicators.get(track.name);
    if (item) {
      item.b.classList.add('hit');
      item.tag.textContent =
        track.role === 'drums'
          ? { 36: 'Kick', 38: 'Snr', 39: 'Clp', 42: 'Hat', 46: 'Hat' }[note.midi] || 'Hit'
          : note.note;
      item.until = now + 0.19;
    }
    // Browser QA can compare the exact scheduled and rendered onset clocks.
    window.dispatchEvent(
      new CustomEvent('soundflight-note', {
        detail: { mode, track: track.name, midi: note.midi, at: event.at, now },
      }),
    );
  }
  function frame(performing) {
    const time = performance.now(),
      dt = Math.min(0.15, (time - last) / 1000);
    last = time;
    const clock = audio.visualClock(),
      playing = audio.state?.playing && audio.ctx?.state === 'running';
    if (button.classList.contains('playing') !== !!playing && lastState) sync(lastState);
    audio.flushVisuals(clock);
    for (const { b, tag, until } of indicators.values()) {
      if (!playing || clock >= until) b.classList.remove('hit');
      if (!playing && tag.textContent !== '··') tag.textContent = '··';
    }
    const metrics = audio.getAudioMetrics();
    ctx.clearRect(0, 0, 280, 64);
    ctx.beginPath();
    for (let x = 0; x < 128; x++) {
      const amp = playing ? (metrics.waveform?.[x] ?? 128) - 128 : 0;
      ctx.lineTo(x * 2.2, 32 + amp * 0.38);
    }
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffda91';
    ctx.stroke();
    if (!visualizer) return;
    const opts = visualizer.visualState;
    if (mode === 'flight' && world)
      world.frame({ clock, dt, playing, metrics, speed: +speed.value, zoom: opts.cameraZoom });
    else {
      visualizer.projectScore(performing ? audio.state : null, audio.transportBeat());
      const old = opts.tunnelSpeed;
      opts.tunnelSpeed = old * Number(speed.value);
      visualizer.render(metrics);
      opts.tunnelSpeed = old;
    }
  }
  return {
    sync,
    note,
    frame,
    message,
    prepare(payload) {
      payload.composer = 'local';
      message('Composing locally…');
    },
    reply(text) {
      el('compose').removeAttribute('aria-busy');
      el('compose').textContent = 'Compose';
      el('compose').disabled = false;
      message(text);
    },
    get provider() {
      return 'Local commands';
    },
  };
}
