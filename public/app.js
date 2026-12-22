// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { bindExportMenu } from './exportMenu.js';
import { cockpit } from './cockpit.js';
// Main frontend controller for Helium · 3D Composer Studio
import { initPerformance } from './performance.js';
import { StudioAudioEngine } from './audioEngine.js';
import { StudioVisualizer, VISUAL_PALETTES } from './visualizer.js';
import { StudioEars } from './ears.js';
import { StudioDrawer } from './studioDrawer.js';
import { StudioTutorials } from './tutorials.js';
import {
  downloadStudioFile,
  exportStereoWavMixdown,
  exportIndividualStemsZip,
} from './wavExporter.js';

const canvas = document.getElementById('scene-canvas');
const audioUnlockBtn = document.getElementById('audio-unlock-btn');
const sessionBadge = document.getElementById('session-badge');
const sessionMeta = document.getElementById('session-meta');
const jsonLog = document.getElementById('json-log');
const jsonPanel = document.getElementById('json-panel');
const streamClock = document.getElementById('stream-clock');
const tracksRail = document.getElementById('tracks-rail');
const btnPlay = document.getElementById('btn-play');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnSaveTake = document.getElementById('btn-save-take');
const takesSelect = document.getElementById('takes-select');
const quantizeSelect = document.getElementById('quantize-select');
const presetSelect = document.getElementById('preset-select');
const exportSelect = document.getElementById('export-select');
const projectFileInput = document.getElementById('project-file-input');
const btnDrawer = document.getElementById('btn-drawer');
const studioDrawerEl = document.getElementById('studio-drawer');
const btnTutorial = document.getElementById('btn-tutorial');
const tutorialPanelEl = document.getElementById('tutorial-panel');
const btnVisuals = document.getElementById('btn-visuals');
const visualsPanel = document.getElementById('visuals-panel');
const visCloseBtn = document.getElementById('vis-close-btn');
const visResetBtn = document.getElementById('vis-reset-btn');
const visZoomInput = document.getElementById('vis-zoom');
const visZoomVal = document.getElementById('vis-zoom-val');
const visZoomInBtn = document.getElementById('vis-zoom-in-btn');
const visZoomOutBtn = document.getElementById('vis-zoom-out-btn');
const visSpeedInput = document.getElementById('vis-speed');
const visSpeedVal = document.getElementById('vis-speed-val');
const visPaletteGrid = document.getElementById('vis-palette-grid');
const visColorCycle = document.getElementById('vis-color-cycle');
const visColorPrimary = document.getElementById('vis-color-primary');
const visColorSecondary = document.getElementById('vis-color-secondary');
const visColorClear = document.getElementById('vis-color-clear');
const visWireframe = document.getElementById('vis-wireframe');
const visRingShape = document.getElementById('vis-ring-shape');
const visNoteShape = document.getElementById('vis-note-shape');
const visCoreShape = document.getElementById('vis-core-shape');
const visGlowInput = document.getElementById('vis-glow');
const visGlowVal = document.getElementById('vis-glow-val');
const visLayerSlabs = document.getElementById('vis-layer-slabs');
const visLayerWave = document.getElementById('vis-layer-wave');
const visLayerStars = document.getElementById('vis-layer-stars');
const visLayerDiscs = document.getElementById('vis-layer-discs');
const visLayerClusters = document.getElementById('vis-layer-clusters');
const btnJson = document.getElementById('btn-json');
const btnProject = document.getElementById('btn-project');

const btnHelp = document.getElementById('btn-help');
const btnClear = document.getElementById('btn-clear');
const btnHum = document.getElementById('btn-hum');
const btnVocal = document.getElementById('btn-vocal');

const midiSelect = document.getElementById('midi-select');
const promptForm = document.getElementById('prompt-form');
const promptInput = document.getElementById('prompt-input');
const interimCaption = document.getElementById('interim-caption');
const voiceBar = document.getElementById('voice-bar');
const voiceActivity = document.getElementById('voice-activity');
const voiceHeard = document.getElementById('voice-heard');
const voiceOutcome = document.getElementById('voice-outcome');
const btnVoiceCorrect = document.getElementById('btn-voice-correct');
const btnVoiceUndo = document.getElementById('btn-voice-undo');
function formatActionSummary(i) {
  if (!i || !i.action) return '';
  switch (i.action) {
    case 'compose.generate_harmony':
      return i.inst ? `Chords (${i.inst.replace(/_/g, ' ')})` : 'Chords';
    case 'compose.set_style':
      return i.style ? `Style: ${i.style}${i.bpm ? ` · ${i.bpm} BPM` : ''}` : 'Style updated';
    case 'compose.set_progression':
      return Array.isArray(i.chords) && i.chords.length ? `Chords: ${i.chords.join(' › ')}` : 'Progression updated';
    case 'compose.generate_bassline':
      return i.inst ? `Bass (${i.inst.replace(/_/g, ' ')})` : 'Bass line';
    case 'compose.generate_arp':
      return 'Sparkling arp';
    case 'compose.generate_drums':
      return i.drumKit ? `Drums (${i.drumKit.replace(/_/g, ' ')})` : 'Drums';
    case 'compose.set_patch':
      if (typeof i.muted === 'boolean') return `${i.muted ? 'Muted' : 'Unmuted'} ${i.track || 'track'}`;
      if (typeof i.solo === 'boolean') return `${i.solo ? 'Soloed' : 'Unsoloed'} ${i.track || 'track'}`;
      if (i.drumKit) return `Drums › ${i.drumKit.replace(/_/g, ' ')}`;
      if (i.voicing) return `${i.track || 'Harmony'} voicing: ${i.voicing}`;
      if (i.fx && Object.keys(i.fx).length > 0) return `Updated ${i.track || 'track'} FX`;
      return i.inst ? `${i.track || 'Track'} › ${i.inst.replace(/_/g, ' ')}` : `Updated ${i.track || 'track'}`;
    case 'music.prompt': return i.summary;
    case 'compose.clean_mix': return 'Clean mix applied';
    case 'transcribe.vocal_melody':
      return `Added melody (${i.track || 'topLine'})`;
    case 'session.control':
      if (i.clearAll) return 'Cleared session';
      if (i.clearTrack) return `Removed ${i.clearTrack}`;
      if (i.bpm) return `Tempo ${i.bpm} BPM`;
      if (i.key) return `Key: ${i.key}`;
      if (typeof i.playing === 'boolean') return i.playing ? 'Playing' : 'Paused';
      if (i.visuals) return 'Visuals updated';
      if (typeof i.swing === 'number') return `Swing ${Math.round(i.swing * 100)}%`;
      return 'Session updated';
    case 'session.undo':
      return i.undone ? `Undid ${i.undone}` : 'Undid last edit';
    case 'session.redo':
      return i.redone ? `Redid ${i.redone}` : 'Redid edit';
    case 'session.save_take':
      return i.name ? `Saved “${i.name}”` : 'Saved take';
    case 'session.restore_take':
      return i.name ? `Restored “${i.name}”` : 'Restored take';
    case 'compose.create_section':
      return i.name ? `Created ${i.name}` : 'Created section';
    case 'compose.switch_section':
      return i.name ? `Switched to ${i.name}` : 'Switched section';
    case 'compose.set_arrangement':
      return 'Updated arrangement';
    case 'session.load_preset':
      return i.preset ? `Loaded ${i.preset}` : 'Loaded preset';
    case 'chatter.ignored':
      return 'Chatter ignored';
    default:
      return i.action;
  }
}

function formatIntentList(intent) {
  return [intent].flat().map(formatActionSummary).filter(Boolean).join(', ');
}

const voiceUi = {
  composing: false, heard: '', outcome: '', outcomeKind: '',
  lastTranscript: '', canUndo: false, hideTimer: null,
};

function scheduleVoiceIdleHide() {
  clearTimeout(voiceUi.hideTimer);
  voiceUi.hideTimer = setTimeout(() => {
    if (voiceUi.composing) return;
    voiceUi.heard = voiceUi.outcome = '';
    renderVoiceBar();
  }, 10000);
}

function renderVoiceBar() {
  voiceBar.hidden = !(voiceUi.heard || voiceUi.outcome || voiceUi.composing);
  voiceBar.className = voiceUi.composing ? 'composing' : voiceUi.outcomeKind;
  voiceActivity.textContent = voiceUi.composing ? 'Composing…' : 'Studio';
  voiceHeard.textContent = voiceUi.heard;
  voiceOutcome.hidden = !voiceUi.outcome;
  voiceOutcome.textContent = voiceUi.outcome;
  btnVoiceCorrect.hidden = !voiceUi.lastTranscript;
  btnVoiceUndo.hidden = !(voiceUi.canUndo && state?.history?.canUndo);
}

function syncVoiceBarFromStreamEntry(entry) {
  if (entry?.event !== 'voice.prompt') return;
  if (entry.transcript) {
    voiceUi.heard = `“${entry.transcript}”`;
    voiceUi.lastTranscript = entry.transcript;
  }
  voiceUi.canUndo = Boolean(entry.intent);
  voiceUi.outcome = entry.intent ? formatIntentList(entry.intent) : '';
  voiceUi.outcomeKind = entry.intent ? 'applied' : '';
  renderVoiceBar();
  scheduleVoiceIdleHide();
}

const statusPill = document.getElementById('status-pill');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const quantizeBadge = document.getElementById('quantize-badge');

// Setup & Help modal elements
const setupModal = document.getElementById('setup-modal');
const helpModal = document.getElementById('help-modal');
const helpCloseBtn = document.getElementById('help-close-btn');
const helpDoneBtn = document.getElementById('help-done-btn');

const trackCardMap = new Map();
const trackPulseTimers = new Map();

function pulseTrackCard(trackName) {
  const card = trackCardMap.get(trackName);
  if (!card) return;
  card.classList.add('active-pulse');
  clearTimeout(trackPulseTimers.get(trackName));
  trackPulseTimers.set(
    trackName,
    setTimeout(() => card.classList.remove('active-pulse'), 130),
  );
}



let state = null;
let audioUnlocked = false;
const bootTime = performance.now();

let visualizer = null;
try {
  visualizer = new StudioVisualizer(canvas);
} catch (error) {
  // Keep audio, setup, editing and exports usable without a WebGL context.
  console.warn('3D visualization unavailable', error);
  btnProject.disabled = true;
  btnProject.textContent = '3D unavailable';
  btnProject.title = 'Projection requires WebGL 2. Audio and editing are available.';
  btnVisuals.disabled = true;
  btnVisuals.title = 'Visualizer options require WebGL 2.';
  statusPill.removeAttribute('title');
  statusPill.style.cursor = 'default';
}
const tutorials = new StudioTutorials(tutorialPanelEl, {
  onToggle: (open) => {
    btnTutorial?.classList.toggle('active', open);
    btnTutorial?.setAttribute('aria-expanded', String(open));
  },
  onSendPrompt: async (prompt) => {
    await ensureAudioUnlocked();
    clearTimeout(voiceUi.hideTimer);
    voiceUi.heard = `“${prompt}”`;
    voiceUi.lastTranscript = prompt;
    voiceUi.composing = true;
    voiceUi.outcome = '';
    voiceUi.outcomeKind = '';
    voiceUi.canUndo = false;
    renderVoiceBar();
    sendWs({ type: 'voice_prompt', transcript: prompt, source: 'tutorial' });
  },
  onClearSession: () => {
    cancelVocalCountIn();
    sendWs({ type: 'direct_tool', tool: 'session_control', args: { clearAll: true } });
  },
  onFeedback: (text) => {
    clearTimeout(replyTimer);
    interimCaption.textContent = text;
    replyTimer = setTimeout(() => {
      if (interimCaption.textContent === text) interimCaption.textContent = '';
    }, 3500);
  },
});

btnTutorial?.addEventListener('click', () => {
  tutorials.toggle();
});

const drawer = new StudioDrawer(studioDrawerEl, {
  onToggle: (open) => {
    btnDrawer.classList.toggle('active', open);
    btnDrawer.setAttribute('aria-expanded', String(open));
  },
  onDirectTool: (tool, args) => {
    ensureAudioUnlocked();
    sendWs({ type: 'direct_tool', tool, args });
  },
  onLoadDrumSample: async (midi, buf) => {
    await ensureAudioUnlocked();
    await audio.loadDrumSample(midi, buf);
  },
});

const audio = new StudioAudioEngine({
  onNoteTriggered: (event,now) => {
    const {track} = event;
    flight.note(event,now);
    if (track?.name) pulseTrackCard(track.name);
  },
  onQuantizeState: ({ pending, mode, beatsUntilCommit }) => {
    document.body.classList.toggle('pending-edit',pending);
    if (pending) {
      const b = Math.max(1, Math.ceil(beatsUntilCommit));
      quantizeBadge.textContent = `⏱ Drops in ${b} ${b === 1 ? 'beat' : 'beats'} (${mode})`;
      quantizeBadge.classList.remove('hidden');
    } else {
      quantizeBadge.classList.add('hidden');
    }
  },
  onSectionAdvance: (nextSection, arrangementIndex) => {
    sendWs({ type: 'section_advance', nextSection, arrangementIndex });
  },
  onBarTick: (pos) => {
    drawer.highlightPlaybackPosition(pos);
  },
});

async function ensureAudioUnlocked() {
  if (!audioUnlocked) {
    await audio.init();
    audioUnlocked = true;
    audioUnlockBtn.classList.add('hidden');
    if (state) audio.updateState(state);

  } else if (audio.ctx?.state === 'suspended') {
    await audio.ctx.resume();
  }
}

audioUnlockBtn.addEventListener('click', ensureAudioUnlocked);

async function refreshMidiOutputs() {
  const outputs = await audio.listMidiOutputs();
  midiSelect.innerHTML = '<option value="">MIDI Out: Built-in Web Audio</option>';
  for (const out of outputs) {
    const opt = document.createElement('option');
    opt.value = out.id;
    opt.textContent = `MIDI Out: ${out.name}`;
    midiSelect.appendChild(opt);
  }
}

midiSelect.addEventListener('change', () => {
  if (midiSelect.value === 'scan') return refreshMidiOutputs();
  audio.selectMidiOutput(midiSelect.value);
});

let replyTimer;
function showCommandReply(data) {
  const response = String(data?.response || '').trim();
  voiceUi.composing = false;
  clearTimeout(replyTimer);
  const caption = response || 'No matching edit.';
  voiceUi.outcome = caption;
  renderVoiceBar();
  scheduleVoiceIdleHide(10000);
  if (caption) {
    interimCaption.textContent = caption;
    replyTimer = setTimeout(() => {
      if (interimCaption.textContent === caption) interimCaption.textContent = '';
    }, 8000);
  }
}

// WebSocket connection to this copy of the studio.
let ws = null;
function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);

  ws.onopen = () => {
    updateStatusPill();
  };

  ws.onmessage = (evt) => {
    let msg;
    try {
      msg = JSON.parse(evt.data);
    } catch {
      return;
    }

    if (msg.type === 'state') {
      if (state?.playing && !msg.data.playing) cancelVocalCountIn();
      state = msg.data;
      audio.updateState(state);
      visualizer?.updateVisualState(state.visuals);
      syncVisualsPanel(state.visuals);
      renderSessionHeader();
      flight.sync(state);
      renderHistoryControls();
      renderTracks();
      drawer.updateState(state);
      performanceStudio.sync();
      renderStreamLog(state.streamLog || []);
      updateStatusPill();
    } else if (msg.type === 'stream') {
      appendStreamCard(msg.data);
      syncVoiceBarFromStreamEntry(msg.data);
    } else if (msg.type === 'stream_update') {
      updateStreamCard(msg.data);
      syncVoiceBarFromStreamEntry(msg.data);
    } else if (msg.type === 'composer_reply') {
      showCommandReply(msg.data);
      flight.reply(msg.data.response);
    } else if (msg.type === 'error') {
      voiceUi.composing = false;
      flight.reply(msg.error);
      voiceUi.outcome = msg.error || 'Error';
      voiceUi.outcomeKind = 'error';
      renderVoiceBar();
      interimCaption.textContent = `Error: ${msg.error}`;
      setTimeout(() => {
        if (interimCaption.textContent.startsWith('Error:')) interimCaption.textContent = '';
      }, 5000);
    }
  };

  ws.onclose = () => {
    flight.sync(null);
    leaveStudio();
    statusDot.className = 'status-dot';
    statusText.textContent = 'Reconnecting to studio server…';
    setTimeout(connectWs, 1500);
  };
}

const performanceStudio = initPerformance(audio, sendWs, () => state, updateStatusPill);
function sendWs(payload) {
  if (payload.type === 'voice_prompt' && !payload.humNotes) {
    if (ws?.readyState!==WebSocket.OPEN) return flight.message('Studio disconnected. Try again after reconnecting.');
    flight.prepare(payload);
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatJsonHtml(obj) {
  const raw = JSON.stringify(obj, null, 2);
  return escapeHtml(raw)
    .replace(/"([^"]+)":/g, '<span class="k">"$1"</span>:')
    .replace(/: "([^"]*)"/g, ': <span class="s">"$1"</span>')
    .replace(/: (-?\d+(\.\d+)?)/g, ': <span class="n">$1</span>');
}

function renderSessionHeader() {
  if (!state) return;
  const chords = (state.progression || []).map((p) => p.chord).join(' › ') || 'empty';
  sessionBadge.textContent = `${state.session} · ${state.bpm} BPM · ${state.style}`;
  btnPlay.textContent = state.playing ? '▶ Playing' : '⏸ Paused';
  btnPlay.classList.toggle('active', Boolean(state.playing));

  const headerObj = {
    session: state.session,
    bpm: state.bpm,
    window: state.window,
    style: state.style,
    voicing: state.voicing || 'close',
    chords,
  };
  sessionMeta.innerHTML = formatJsonHtml(headerObj);
}

function renderHistoryControls() {
  const hist = state?.history || {};
  const canUndo = Boolean(hist.canUndo);
  const canRedo = Boolean(hist.canRedo);
  const takes = Array.isArray(hist.takes) ? hist.takes : [];

  btnUndo.disabled = !canUndo;
  btnUndo.title = hist.lastUndoLabel
    ? `Undo: ${hist.lastUndoLabel} (Ctrl+Z)`
    : 'Nothing to undo (Ctrl+Z)';

  btnRedo.disabled = !canRedo;
  btnRedo.title = hist.lastRedoLabel
    ? `Redo: ${hist.lastRedoLabel} (Ctrl+Shift+Z)`
    : 'Nothing to redo (Ctrl+Shift+Z)';

  takesSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = takes.length > 0 ? `Takes (${takes.length})` : 'Takes (0)';
  takesSelect.appendChild(placeholder);

  for (const take of takes) {
    const opt = document.createElement('option');
    opt.value = take.name;
    opt.textContent = `${take.name} — ${take.summary}`;
    takesSelect.appendChild(opt);
  }
  takesSelect.disabled = takes.length === 0;
}

function createLogCard(entry) {
  const div = document.createElement('div');
  const isTool = entry.event === 'tool.call';
  const isPitch = entry.event === 'pitch.note' || entry.event === 'voice.hum';
  div.className = `log-card${isTool ? ' tool' : isPitch ? ' pitch' : ''}`;
  if (entry.id) div.dataset.entryId = String(entry.id);
  if (entry.status && entry.event === 'voice.prompt') div.classList.add('voice');

  let display;
  if (entry.event === 'pitch.note') {
    display = {
      note: entry.note,
      dur: entry.dur,
      beat: entry.beat,
      hz: entry.hz,
    };
  } else if (entry.event === 'tool.call') {
    display = { t: entry.t, intent: entry.intent };
  } else {
    display = {
      t: entry.t,
      event: entry.event,
      inst: entry.inst || 'voice_engine',
      transcript: entry.transcript,
      status: entry.status,
      ...(entry.intent ? { intent: entry.intent } : {}),
    };
  }
  div.innerHTML = formatJsonHtml(display);
  return div;
}

const logHistory = document.getElementById('json-history');
const logWidth = document.getElementById('json-width');
let browsingLog = false;
let fitFrame = 0;

function fitLog() {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    const cards = [...jsonLog.children];
    logHistory.textContent = browsingLog ? 'Live' : `History (${cards.length})`;
    logHistory.setAttribute('aria-pressed', String(browsingLog));
    for (const card of cards) {
      card.hidden = false;
      card.classList.remove('compact');
    }
    if (browsingLog || !cards.length) return;
    // A live log should never start on the closing brace of an older event.
    // Fit whole cards. One very large payload can scroll inside the panel.
    jsonLog.scrollTop = 0;
    const bottom = jsonLog.getBoundingClientRect().bottom - 8;
    // Try wrapping the latest event inline before resorting to scrolling.
    if (cards[0].getBoundingClientRect().bottom > bottom) cards[0].classList.add('compact');
    const firstPartial = cards.findIndex((card, i) => i > 0 && card.getBoundingClientRect().bottom > bottom);
    if (firstPartial >= 0) {
      for (const card of cards.slice(firstPartial)) card.hidden = true;
    }
  });
}

logHistory.addEventListener('click', () => {
  browsingLog = !browsingLog;
  jsonLog.scrollTop = 0;
  fitLog();
});
logWidth.addEventListener('click', () => {
  const wide = jsonPanel.classList.toggle('wide');
  logWidth.textContent = wide ? 'Narrow' : 'Widen';
  logWidth.setAttribute('aria-pressed', String(wide));
  fitLog();
});
new ResizeObserver(fitLog).observe(jsonLog);

function updateStreamCard(entry) {
  if (!entry?.id) return;
  const existing = jsonLog.querySelector(`[data-entry-id="${entry.id}"]`);
  if (existing) {
    existing.replaceWith(createLogCard(entry));
    fitLog();
  }
}

function renderStreamLog(entries) {
  const previous = jsonLog.scrollTop;
  const cards = entries.slice(-50).reverse().map(createLogCard);
  jsonLog.replaceChildren(...cards);
  jsonLog.scrollTop = browsingLog ? previous : 0;
  fitLog();
}

function appendStreamCard(entry) {
  jsonLog.prepend(createLogCard(entry));
  while (jsonLog.children.length > 50) jsonLog.lastChild.remove();
  fitLog();
}

function renderTracks() {
  if (!state) return;
  const tracks = Object.values(state.tracks || {});
  tracksRail.innerHTML = '';
  trackCardMap.clear();

  if (tracks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'track-card';
    empty.innerHTML = `
      <div class="track-name">No tracks yet</div>
      <div class="track-meta">Type “Add a disco beat” to start.</div>
    `;
    tracksRail.appendChild(empty);
    return;
  }

  for (const tr of tracks) {
    const card = document.createElement('div');
    const meta = tr.role === 'vocals'
      ? (audio.vocalBuffer ? 'This tab' : 'No local audio')
      : `${tr.notes?.length || 0} notes · ch ${tr.midiChannel}`;
    card.className = `track-card${tr.muted ? ' muted' : ''}${tr.solo ? ' solo' : ''}`;
    card.innerHTML = `
      <div class="track-row">
        <button type="button" class="track-title-btn" title="Open ${escapeHtml(tr.name)} in Studio Mixer &amp; Piano Roll">
          <span class="track-led" aria-hidden="true"></span>
          <span class="track-name">${escapeHtml(tr.name)}</span>
        </button>
        <div class="track-btns">
          <button type="button" class="mute-btn btn-track-solo${tr.solo ? ' solo-on' : ''}" title="${tr.solo ? 'Unsolo' : 'Solo'} ${escapeHtml(tr.name)}">S</button>
          <button type="button" class="mute-btn btn-track-mute${tr.muted ? ' mute-on' : ''}" title="${tr.muted ? 'Unmute' : 'Mute'} ${escapeHtml(tr.name)}">${tr.muted ? 'UNMUTE' : 'MUTE'}</button>
        </div>
      </div>
      <div class="track-row">
        <span class="track-inst">${tr.role === 'vocals' ? 'Vocal loop' : escapeHtml(tr.inst.replace(/_/g, ' '))}</span>
        <span class="track-meta">${escapeHtml(meta)}</span>
      </div>
    `;
    card.querySelector('.track-title-btn').addEventListener('click', () => {
      drawer.selectedTrack = tr.name;
      drawer.toggle(true);
    });
    card.querySelector('.btn-track-solo').addEventListener('click', () => {
      ensureAudioUnlocked();
      sendWs({
        type: 'direct_tool',
        tool: 'compose_set_patch',
        args: { track: tr.name, solo: !tr.solo },
      });
    });
    card.querySelector('.btn-track-mute').addEventListener('click', () => {
      ensureAudioUnlocked();
      sendWs({
        type: 'direct_tool',
        tool: 'compose_set_patch',
        args: { track: tr.name, muted: !tr.muted },
      });
    });
    trackCardMap.set(tr.name, card);
    tracksRail.appendChild(card);
  }
}

function updateStatusPill() {
  
  statusDot.className = 'status-dot';

  if (ears.vocalActive) {
    statusDot.classList.add('thinking');
    statusText.textContent = '🎤 Recording vocal audio take — synced to loop';
    return;
  }

  if (ears.humActive) {
    statusDot.classList.add('thinking');
    statusText.textContent = '🎵 Humming capture live — press H or Hum to finish the melody';
    return;
  }

  statusDot.classList.add('connected');
  statusText.textContent = flight.provider + ' · Local studio';
}

// The browser handles hum and vocal loops. No audio upload.
const ears = new StudioEars({
  getBpm: () => state?.bpm || 122,
  onError: (err) => {
    leaveStudio();
    interimCaption.textContent = `Mic error: ${err.message}`;
  },
  onHumNote: (noteObj) => {
    interimCaption.textContent = `🎵 ${noteObj.note} (${noteObj.hz} Hz · ${noteObj.beat})`;
    sendWs({ type: 'pitch_preview', ...noteObj });
  },
  onHumFinished: (notes) => {
    interimCaption.textContent = `Sending ${notes.length} hummed notes to the studio…`;
    sendWs({
      type: 'voice_prompt',
      transcript: `Map hummed pitches (${notes.length} notes) onto topLine.`,
      source: 'vocal_pitch_engine',
      humNotes: notes,
    });
    setTimeout(() => {
      if (interimCaption.textContent.startsWith('Sending')) interimCaption.textContent = '';
    }, 3500);
  },
  onVocalStatus: (active, label) => {
    syncMicControls();
    btnVocal.classList.toggle('live', active);
    btnVocal.textContent = active ? 'Finish loop' : 'Record loop';
    if (label) interimCaption.textContent = label;
    updateStatusPill();
  },
  onVocalFinished: async (blob, { bars }) => {
    try {
      interimCaption.textContent = '🎤 Aligning vocal take to loop…';
      await audio.setVocalAudioBlob(blob, { bars, latencyCompMs: 45 });
      sendWs({
        type: 'direct_tool',
        tool: 'vocals_register_take',
        args: { bars, latencyCompMs: 45 },
      });
      interimCaption.textContent = '🎤 Loop recorded. Use MUTE on the vocals track to silence playback.';
      setTimeout(() => {
        if (interimCaption.textContent.startsWith('🎤')) interimCaption.textContent = '';
      }, 4000);
    } catch (err) {
      interimCaption.textContent = `Vocal decode error: ${err.message}`;
    }
  },
});

const idleVocalLabel = btnVocal.textContent.trim();
let countIn = null;
let micOpening = null;

function syncMicControls() {
  btnHum.disabled = Boolean(micOpening || ears.vocalActive);
  btnVocal.disabled = Boolean(micOpening || ears.humActive);
}

function cancelVocalCountIn() {
  if (!countIn) return false;
  clearTimeout(countIn.deadline);
  countIn.abort();
  countIn = null;
  audio.cancelCountIn();
  ears.stopVocalCapture(false);
  btnVocal.textContent = idleVocalLabel;
  btnVocal.classList.remove('live');
  interimCaption.textContent = 'Count-in cancelled';
  return true;
}

async function toggleMicMode(toggle) {
  cancelVocalCountIn();
  const pending = micOpening = {};
  syncMicControls();
  try {
    await ensureAudioUnlocked();
    if (pending !== micOpening) return;
    await toggle();
    updateStatusPill();
  } catch (err) {
    if (pending !== micOpening) return;
    leaveStudio();
    interimCaption.textContent = `Mic error: ${err.message}`;
  } finally {
    if (pending === micOpening) micOpening = null;
    syncMicControls();
  }
}

btnVoiceCorrect.addEventListener('click', () => {
  if (!voiceUi.lastTranscript) return;
  promptInput.value = voiceUi.lastTranscript;
  promptInput.focus();
  promptInput.select();
});

btnVoiceUndo.addEventListener('click', () => {
  if (!btnUndo.disabled) {
    btnUndo.click();
    voiceUi.canUndo = false;
    renderVoiceBar();
  }
});

btnHum.addEventListener('click', () => toggleMicMode(async () => {
  const active = await ears.toggleHum();
  btnHum.classList.toggle('hum-live', active);
  btnHum.textContent = active ? 'Finish melody' : '🎵 Hum';
}));

btnVocal.addEventListener('click', async () => {
  if (cancelVocalCountIn()) return;
  if (ears.vocalActive) {
    ears.stopVocalCapture(true);
    return;
  }
  const request = new AbortController();
  countIn = request;
  btnVocal.textContent = 'Cancel count-in';
  btnVocal.classList.add('live');
  const failed = (err) => {
    if (request.signal.aborted) return;
    cancelVocalCountIn();
    interimCaption.textContent = `Vocal mic error: ${err.message}`;
  };
  try {
    const bars = state?.bars || 4;
    await ensureAudioUnlocked();
    if (request.signal.aborted) return;
    if (!await ears.prepareVocalStream(request.signal)) return;
    if (request.signal.aborted) return;
    if (!state?.playing) {
      sendWs({ type: 'direct_tool', tool: 'session_control', args: { playing: true } });
    }
    interimCaption.textContent = `🎤 After four clicks, your voice will record and repeat for ${bars} bars.`;
    // Bound a stalled transport after permission has been granted.
    request.deadline = setTimeout(() => failed(Error('Count-in timed out.')), 20000);
    audio.scheduleCountInAndRecord(async (bpm) => {
      if (request.signal.aborted) return;
      try {
        await ears.startVocalCapture({ bars, bpm });
        clearTimeout(request.deadline);
        if (countIn === request) countIn = null;
      } catch (err) {
        failed(err);
      }
    }, failed);
  } catch (err) {
    failed(err);
  }
});

quantizeSelect.addEventListener('change', () => {
  audio.setQuantization(quantizeSelect.value);
});

async function loadStarterPresetsList() {
  try {
    const res = await fetch('/api/presets').then((r) => r.json());
    presetSelect.innerHTML = '<option value="">✨ Presets</option>';
    for (const p of res.presets || []) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} (${p.bpm} BPM)`;
      presetSelect.appendChild(opt);
    }
  } catch {}
}

presetSelect.addEventListener('change', async () => {
  const id = presetSelect.value;
  if (!id) return;
  await ensureAudioUnlocked();
  try {
    await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'POST' });
  } finally {
    presetSelect.value = '';
  }
});

async function handleExportAction(action, loops = 1) {
  if (!state) return;
  try {
    if (action === 'midi') {
      await downloadStudioFile(action, loops);
      interimCaption.textContent = '⬇ Downloaded Standard MIDI (.mid)';
    } else if (action === 'wav') {
      interimCaption.textContent = '⏳ Rendering stereo WAV mixdown…';
      await exportStereoWavMixdown(state, audio, loops);
      interimCaption.textContent = '⬇ Downloaded Stereo Mixdown (.wav)';
    } else if (action === 'stems') {
      interimCaption.textContent = '⏳ Rendering individual WAV stems…';
      const names = await exportIndividualStemsZip(state, audio, loops);
      interimCaption.textContent = `⬇ Downloaded ${names.length} stems (.zip)`;
    } else if (action === 'save_json') {
      await downloadStudioFile(action);
      interimCaption.textContent = '⬇ Saved portable .helium.json project';
    } else if (action === 'load_json') {
      projectFileInput.click();
      return;
    }
    setTimeout(() => {
      if (interimCaption.textContent.startsWith('⬇')) interimCaption.textContent = '';
    }, 3500);
  } catch (err) {
    interimCaption.textContent = `Export error: ${err.message}`;
  }
}

bindExportMenu(exportSelect, handleExportAction);

projectFileInput.addEventListener('change', async () => {
  const file = projectFileInput.files?.[0];
  projectFileInput.value = '';
  if (!file) return;
  try {
    if (file.size > 4 * 1024 * 1024) throw Error('Project exceeds 4 MiB.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    const resp = await fetch('/api/session/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: text,
    });
    const res = await resp.json();
    interimCaption.textContent = res.ok
      ? `📂 Loaded project: ${res.session} (${res.bpm} BPM)`
      : `Import error: ${res.error}`;
  } catch (err) {
    interimCaption.textContent = `Import error: ${err.message}`;
  }
});

btnDrawer.addEventListener('click', () => {
  drawer.toggle();
});

// === 3D Visualizer Options Panel (Zoom, Speed, Colors, Shapes, Layers) ===
let visualsSyncTimer = null;
let pendingVisualPatch = {};

function hexToCss(num) {
  return `#${Number(num || 0).toString(16).padStart(6, '0')}`;
}

function buildVisualPaletteSwatches() {
  if (!visPaletteGrid) return;
  visPaletteGrid.innerHTML = '';
  for (const [id, pal] of Object.entries(VISUAL_PALETTES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vis-swatch';
    btn.dataset.paletteId = id;
    btn.style.setProperty('--swatch-a', hexToCss(pal.ringA));
    btn.style.setProperty('--swatch-b', hexToCss(pal.highway));
    btn.innerHTML = `<span class="swatch-dot"></span><span>${escapeHtml(pal.label)}</span>`;
    btn.addEventListener('click', () => {
      applyVisualPatch({
        palette: id,
        customPrimaryColor: '',
        customSecondaryColor: '',
      });
    });
    visPaletteGrid.appendChild(btn);
  }
}

function applyVisualPatch(patch, { debounceMs = 0 } = {}) {
  // Apply immediately to the Three.js scene for 60fps feedback
  visualizer?.updateVisualState(patch);
  if (state) {
    state.visuals = { ...(state.visuals || {}), ...patch };
    syncVisualsPanel(state.visuals);
  }

  pendingVisualPatch = { ...pendingVisualPatch, ...patch };
  if (visualsSyncTimer) clearTimeout(visualsSyncTimer);

  const flush = () => {
    const toSend = pendingVisualPatch;
    pendingVisualPatch = {};
    visualsSyncTimer = null;
    if (Object.keys(toSend).length > 0) {
      sendWs({ type: 'direct_tool', tool: 'session_control', args: { visuals: toSend } });
    }
  };

  if (debounceMs > 0) {
    visualsSyncTimer = setTimeout(flush, debounceMs);
  } else {
    flush();
  }
}

function syncVisualsPanel(v) {
  if (!v || !visualsPanel) return;
  const zoom = Number(v.cameraZoom ?? 1.0);
  const speed = Number(v.tunnelSpeed ?? 1.0);
  const glow = Number(v.coreGlow ?? 0.65);

  if (document.activeElement !== visZoomInput) visZoomInput.value = String(zoom);
  visZoomVal.textContent = `${zoom.toFixed(2)}x`;
  if (document.activeElement !== visSpeedInput) visSpeedInput.value = String(speed);
  visSpeedVal.textContent = `${speed.toFixed(2)}x`;
  if (document.activeElement !== visGlowInput) visGlowInput.value = String(glow);
  visGlowVal.textContent = `${Math.round(glow * 100)}%`;

  visColorCycle.checked = Boolean(v.colorCycle);
  visWireframe.checked = Boolean(v.wireframe);
  visRingShape.value = v.ringShape || 'torus';
  visNoteShape.value = v.noteShape || 'box';
  visCoreShape.value = v.coreShape || 'sphere';
  visLayerSlabs.checked = v.showSlabs !== false;
  visLayerWave.checked = v.showWaveform !== false;
  visLayerStars.checked = v.showStarfield !== false;
  visLayerDiscs.checked = Boolean(v.showGoldDiscs);
  visLayerClusters.checked = Boolean(v.showBlockClusters);

  const pal = VISUAL_PALETTES[v.palette] || VISUAL_PALETTES.magenta_cyan;
  if (document.activeElement !== visColorPrimary) {
    visColorPrimary.value = v.customPrimaryColor || hexToCss(pal.ringA);
  }
  if (document.activeElement !== visColorSecondary) {
    visColorSecondary.value = v.customSecondaryColor || hexToCss(pal.highway);
  }

  visPaletteGrid?.querySelectorAll('.vis-swatch').forEach((btn) => {
    const active = btn.dataset.paletteId === (v.palette || 'magenta_cyan') && !v.customPrimaryColor && !v.customSecondaryColor;
    btn.classList.toggle('active', active);
  });
}

function toggleVisualsPanel(forceState = null) {
  if (!visualizer) return;
  const shouldOpen = forceState !== null ? Boolean(forceState) : visualsPanel.classList.contains('hidden');
  visualsPanel.classList.toggle('hidden', !shouldOpen);
  btnVisuals.classList.toggle('active', shouldOpen);
  btnVisuals.setAttribute('aria-expanded', String(shouldOpen));
  if (shouldOpen && state?.visuals) syncVisualsPanel(state.visuals);
}

function nudgeCameraZoom(delta) {
  if (!visualizer) return;
  const cur = Number(visualizer.visualState?.cameraZoom ?? state?.visuals?.cameraZoom ?? 1.0);
  const next = Number(Math.max(0.5, Math.min(2.5, cur + delta)).toFixed(2));
  applyVisualPatch({ cameraZoom: next }, { debounceMs: 140 });
}

btnVisuals.addEventListener('click', () => toggleVisualsPanel());
visCloseBtn.addEventListener('click', () => toggleVisualsPanel(false));

visZoomInput.addEventListener('input', () => {
  applyVisualPatch({ cameraZoom: Number(visZoomInput.value) }, { debounceMs: 120 });
});
visZoomInBtn.addEventListener('click', () => nudgeCameraZoom(-0.25));
visZoomOutBtn.addEventListener('click', () => nudgeCameraZoom(0.25));

visSpeedInput.addEventListener('input', () => {
  applyVisualPatch({ tunnelSpeed: Number(visSpeedInput.value) }, { debounceMs: 120 });
});
visualsPanel.querySelectorAll('[data-vis-speed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    applyVisualPatch({ tunnelSpeed: Number(btn.getAttribute('data-vis-speed')) });
  });
});

visColorCycle.addEventListener('change', () => applyVisualPatch({ colorCycle: visColorCycle.checked }));
visColorPrimary.addEventListener('input', () => {
  applyVisualPatch({ customPrimaryColor: visColorPrimary.value }, { debounceMs: 140 });
});
visColorSecondary.addEventListener('input', () => {
  applyVisualPatch({ customSecondaryColor: visColorSecondary.value }, { debounceMs: 140 });
});
visColorClear.addEventListener('click', () => {
  applyVisualPatch({ customPrimaryColor: '', customSecondaryColor: '' });
});

visWireframe.addEventListener('change', () => applyVisualPatch({ wireframe: visWireframe.checked }));
visRingShape.addEventListener('change', () => applyVisualPatch({ ringShape: visRingShape.value }));
visNoteShape.addEventListener('change', () => applyVisualPatch({ noteShape: visNoteShape.value }));
visCoreShape.addEventListener('change', () => applyVisualPatch({ coreShape: visCoreShape.value }));

visGlowInput.addEventListener('input', () => {
  applyVisualPatch({ coreGlow: Number(visGlowInput.value) }, { debounceMs: 120 });
});
visLayerSlabs.addEventListener('change', () => applyVisualPatch({ showSlabs: visLayerSlabs.checked }));
visLayerWave.addEventListener('change', () => applyVisualPatch({ showWaveform: visLayerWave.checked }));
visLayerStars.addEventListener('change', () => applyVisualPatch({ showStarfield: visLayerStars.checked }));
visLayerDiscs.addEventListener('change', () => applyVisualPatch({ showGoldDiscs: visLayerDiscs.checked }));
visLayerClusters.addEventListener('change', () => applyVisualPatch({ showBlockClusters: visLayerClusters.checked }));

visResetBtn.addEventListener('click', () => {
  applyVisualPatch({
    palette: 'magenta_cyan',
    cameraZoom: 1.0,
    tunnelSpeed: 1.0,
    coreGlow: 0.65,
    ringShape: 'torus',
    noteShape: 'box',
    coreShape: 'sphere',
    wireframe: false,
    colorCycle: false,
    customPrimaryColor: '',
    customSecondaryColor: '',
    showSlabs: true,
    showWaveform: true,
    showStarfield: true,
    showGoldDiscs: false,
    showBlockClusters: false,
  });
});

// Mouse wheel directly on the 3D canvas zooms smoothly out/in
window.addEventListener(
  'wheel',
  (e) => {
    if (
      e.target.closest('dialog,.console') ||
      e.target.closest('.json-stream-panel') ||
      e.target.closest('.tracks-rail') ||
      e.target.closest('.studio-drawer') ||
      e.target.closest('.visuals-panel') ||
      e.target.closest('.setup-card')
    ) {
      return;
    }
    const delta = e.deltaY > 0 ? 0.12 : -0.12;
    nudgeCameraZoom(delta);
  },
  { passive: true },
);

buildVisualPaletteSwatches();

promptForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await ensureAudioUnlocked();
  const text = promptInput.value.trim();
  if (!text) {
    return;
  }
  promptInput.value = '';
  clearTimeout(voiceUi.hideTimer);
  voiceUi.heard = `“${text}”`;
  voiceUi.lastTranscript = text;
  voiceUi.composing = true;
  voiceUi.outcome = '';
  voiceUi.outcomeKind = '';
  voiceUi.canUndo = false;
  renderVoiceBar();
  sendWs({ type: 'voice_prompt', transcript: text, source: 'voice_engine' });
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', async () => {
    await ensureAudioUnlocked();
    const prompt = chip.getAttribute('data-prompt');
    if (prompt) {
      chip.classList.add('sending');
      setTimeout(() => chip.classList.remove('sending'), 550);
      clearTimeout(voiceUi.hideTimer);
      voiceUi.heard = `“${prompt}”`;
      voiceUi.lastTranscript = prompt;
      voiceUi.composing = true;
      voiceUi.outcome = '';
      voiceUi.outcomeKind = '';
      voiceUi.canUndo = false;
      renderVoiceBar();
      sendWs({ type: 'voice_prompt', transcript: prompt, source: 'voice_engine' });
    }
  });
});

btnPlay.addEventListener('click', async () => {
  const unlockOnly = state?.playing && !audioUnlocked;
  await ensureAudioUnlocked();
  sendWs({
    type: 'direct_tool',
    tool: 'session_control',
    args: { playing: unlockOnly || !(state?.playing ?? true) },
  });
});

btnUndo.addEventListener('click', async () => {
  if (btnUndo.disabled) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_undo', args: { steps: 1 } });
});

btnRedo.addEventListener('click', async () => {
  if (btnRedo.disabled) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_redo', args: { steps: 1 } });
});

btnSaveTake.addEventListener('click', async () => {
  await ensureAudioUnlocked();
  const used = new Set((state?.history?.takes || []).map((take) => take.name.toLowerCase()));
  let nextNum = 1;
  while (used.has(`take ${nextNum}`)) nextNum++;
  const suggested = `Take ${nextNum}`;
  const name = window.prompt('Name this take (e.g. "Organ Version", "Take 1"):', suggested);
  if (name === null) return;
  sendWs({
    type: 'direct_tool',
    tool: 'session_save_take',
    args: { name: name.trim() },
  });
});

takesSelect.addEventListener('change', async () => {
  const name = takesSelect.value;
  if (!name) return;
  await ensureAudioUnlocked();
  sendWs({ type: 'direct_tool', tool: 'session_restore_take', args: { name } });
  takesSelect.value = '';
});

btnJson.addEventListener('click', () => {
  jsonPanel.classList.toggle('hidden');
  btnJson.classList.toggle('active', !jsonPanel.classList.contains('hidden'));
});

function toggleProjectionMode() {
  if (!visualizer) return;
  if (!document.body.classList.contains('projection-mode')) leaveStudio();
  document.body.classList.toggle('projection-mode');
  const on = document.body.classList.contains('projection-mode');
  btnProject.classList.toggle('active', on);
}

btnProject.addEventListener('click', toggleProjectionMode);
statusPill.addEventListener('click', toggleProjectionMode);

btnClear.addEventListener('click', () => {
  cancelVocalCountIn();
  sendWs({ type: 'direct_tool', tool: 'session_control', args: { clearAll: true } });
});

function openHelpModal() {
  helpModal.classList.remove('hidden');
}

function closeHelpModal() {
  helpModal.classList.add('hidden');
}

btnHelp?.addEventListener('click', openHelpModal);
helpCloseBtn?.addEventListener('click', closeHelpModal);
helpDoneBtn?.addEventListener('click', closeHelpModal);
helpModal?.addEventListener('click', (e) => {
  if (e.target === helpModal) closeHelpModal();
});

// Keyboard shortcuts (ignored while typing inside input or modals)
window.addEventListener('keydown', async (e) => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  if (e.code==='Space' && e.target.closest?.('button') && !e.shiftKey && document.body.classList.contains('flying')) return;
  if (e.key === 'Escape' && document.body.classList.contains('projection-mode')) {toggleProjectionMode();return;}
  if (e.key === 'Escape') {
    if (helpModal && !helpModal.classList.contains('hidden')) {
      closeHelpModal();
      return;
    }
    if (tutorials.isOpen) {
      tutorials.toggle(false);
      return;
    }
  }
  if (
    e.target?.closest?.('input, textarea, select, [contenteditable="true"]') ||
    !setupModal.classList.contains('hidden') ||
    (helpModal && !helpModal.classList.contains('hidden'))
  ) {
    if (e.key === 'Escape' && !setupModal.classList.contains('hidden')) {
      setupModal.close();
    }
    return;
  }
  if (document.body.classList.contains('flying') && !e.metaKey && !e.ctrlKey) {
    if(e.key.toLowerCase()==='f') toggleProjectionMode();
    else if(e.code==='Space' && !e.repeat){e.preventDefault();btnPlay.click();}
    else if(['d','g','h','v','j','t','?'].includes(e.key.toLowerCase())) document.getElementById('studio-open').click();
    else return;
    if(e.key.toLowerCase()==='f' || e.code==='Space') return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      btnRedo.click();
    } else {
      btnUndo.click();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    btnRedo.click();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  if (e.repeat && ['m', 'h', 'v'].includes(e.key.toLowerCase())) return;
  if (e.key === 'Escape' && (micOpening || countIn || ears.humActive || ears.vocalActive)) {
    leaveStudio();
    return;
  }
  if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault();
    if (e.repeat) return;
    btnPlay.click();
  } else if (e.key === '?') {
    openHelpModal();
  } else if (e.key.toLowerCase() === 'f') {
    toggleProjectionMode();
  } else if (e.key.toLowerCase() === 'j') {
    btnJson.click();
  } else if (e.key.toLowerCase() === 'h') {
    btnHum.click();
  } else if (e.key.toLowerCase() === 'v') {
    btnVocal.click();
  } else if (e.key.toLowerCase() === 'd') {
    btnDrawer.click();
  } else if (e.key.toLowerCase() === 't') {
    tutorials.toggle();
  } else if (e.key.toLowerCase() === 'g') {
    toggleVisualsPanel();
  } else if (e.key === '-' || e.key === '_') {
    nudgeCameraZoom(0.2); // Zoom out
  } else if (e.key === '=' || e.key === '+') {
    nudgeCameraZoom(-0.2); // Zoom in
  }
});

// 60fps render loop + live clock
function animate() {
  requestAnimationFrame(animate);
  flight.frame(performanceStudio.enabled);
  streamClock.textContent = `${((performance.now() - bootTime) / 1000).toFixed(2)}s`;
}

function leaveStudio() {
  micOpening = null;
  ears.cancelCapture();
  cancelVocalCountIn();
  btnHum.classList.remove('hum-live');
  btnHum.textContent = '🎵 Hum';
  syncMicControls();
  updateStatusPill();
}
window.addEventListener('pagehide', leaveStudio);
const flight = cockpit({visualizer,audio,leaveStudio,unlock:ensureAudioUnlocked,send:sendWs,projection:toggleProjectionMode,refreshStatus:updateStatusPill});
connectWs();
loadStarterPresetsList();
animate();
