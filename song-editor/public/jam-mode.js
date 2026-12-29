// SoundFlight Jam Mode: 3D perspective rhythm highway, switchable 4-lane keys (D/F/J/K, A/S/D/F, Space/I/O/P),
// hold sustains, Star Power / Overdrive bonus mode, Rock Meter, and High Scores.
import {
  LANES,
  KEY_LAYOUTS,
  DEFAULT_KEY_LAYOUT,
  keyLayoutConfig,
  DIFFICULTIES,
  chartSong,
  difficultyConfig,
  multiplierFor,
  scoreHit,
  gradeFor,
  starsFor,
  getBestScore,
  getLeaderboard,
  recordHighScore,
} from './jam-chart.js';

const JAM_PREFS_KEY = 'soundflight-jam-prefs-v3';

// Lightweight WebAudio feedback synth (miss thud, overdrive whoosh, fanfare)
function createJamSfx() {
  let ctx = null;
  const ensure = () => {
    if (!ctx && typeof AudioContext !== 'undefined') ctx = new AudioContext();
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };
  return {
    miss() {
      const c = ensure();
      if (!c) return;
      const now = c.currentTime;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.13);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    },
    overdrive() {
      const c = ensure();
      if (!c) return;
      const now = c.currentTime;
      [330, 495, 660, 990].forEach((freq, idx) => {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.045);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + idx * 0.045 + 0.36);
        gain.gain.setValueAtTime(0.001, now + idx * 0.045);
        gain.gain.linearRampToValueAtTime(0.09, now + idx * 0.045 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.045 + 0.42);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now + idx * 0.045);
        osc.stop(now + idx * 0.045 + 0.44);
      });
    },
    starPhrase() {
      const c = ensure();
      if (!c) return;
      const now = c.currentTime;
      [587.33, 880, 1174.66].forEach((freq, idx) => {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.04);
        gain.gain.setValueAtTime(0.075, now + idx * 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.04 + 0.24);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now + idx * 0.04);
        osc.stop(now + idx * 0.04 + 0.26);
      });
    },
    finish(great = true) {
      const c = ensure();
      if (!c) return;
      const now = c.currentTime;
      const freqs = great ? [523.25, 659.25, 783.99, 1046.5] : [392, 349.23, 329.63];
      freqs.forEach((f, idx) => {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + idx * 0.09);
        gain.gain.setValueAtTime(0.08, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + idx * 0.09 + 0.45);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.48);
      });
    },
  };
}

export function createJamMode({ $, getSong, getAssets, player, startPlayback, stopPlayback, seekTo, sky, onHueBurst, notice }) {
  const sfx = createJamSfx();
  let prefs = { difficulty: 'easy', keyLayout: DEFAULT_KEY_LAYOUT, noFail: true, sfx: true, offsetMs: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(JAM_PREFS_KEY) || '{}');
    if (saved && typeof saved === 'object') prefs = { ...prefs, ...saved };
  } catch {
    /* ignore */
  }
  prefs.keyLayout = keyLayoutConfig(prefs.keyLayout).id;
  const activeLayout = () => keyLayoutConfig(prefs.keyLayout);
  const laneForCode = (code) => {
    const idx = activeLayout().codes.indexOf(code);
    return idx >= 0 ? idx : undefined;
  };
  const savePrefs = () => {
    try {
      localStorage.setItem(JAM_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* ignore */
    }
  };

  let open = false;
  let running = false;
  let finished = false;
  let failedOut = false;
  let chart = null;
  let states = [];
  let phraseState = new Map();
  let score = 0;
  let streak = 0;
  let maxStreak = 0;
  let rock = 60; // 0..100
  let starPower = 0; // 0..100
  let overdrive = false;
  let counts = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  let accSum = 0;
  let judged = 0;
  let heldLanes = [false, false, false, false];
  let receptorFlash = [0, 0, 0, 0];
  let shake = 0;
  let lastPopup = { text: '', color: '#fff', age: 9 };
  let overdriveBannerAge = 9;
  let particles = [];
  let lastTickMs = 0;
  let wasExpandedBeforeJam = false;

  const canvas = $('jam-canvas');
  const ctx2d = canvas ? canvas.getContext('2d') : null;

  function currentTitle() {
    return getSong()?.title || 'Untitled';
  }

  function resizeCanvas() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.round(canvas.clientWidth || window.innerWidth));
    const h = Math.max(320, Math.round(canvas.clientHeight || window.innerHeight));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
  }

  function syncBestPreview() {
    const best = getBestScore(currentTitle(), prefs.difficulty);
    const el = $('jam-best');
    if (el) el.textContent = best ? `${best.score.toLocaleString()} (${best.grade})` : 'None yet';
    const noteCountEl = $('jam-chart-meta');
    if (noteCountEl && chart) {
      const cfg = difficultyConfig(prefs.difficulty);
      noteCountEl.textContent = `${chart.notes.length} notes · ${Math.round(chart.bpm)} BPM · ${cfg.tagline}`;
    }
  }

  function buildChart() {
    chart = chartSong(getSong(), getAssets(), prefs.difficulty);
    states = chart.notes.map((n) => ({
      note: n,
      status: 'pending', // pending | holding | hit | missed
      holdEndDone: false,
      sustainCredit: 0,
    }));
    phraseState = new Map();
    for (const n of chart.notes) {
      if (n.phraseId > 0) {
        if (!phraseState.has(n.phraseId)) phraseState.set(n.phraseId, { total: 0, hit: 0, broken: false });
        phraseState.get(n.phraseId).total++;
      }
    }
    syncBestPreview();
  }

  const fmtClock = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    return m + ':' + String(s % 60).padStart(2, '0');
  };

  function updateProgressUi(nowSec = 0) {
    const dur = Math.max(0, chart?.duration || 0);
    const clamped = dur > 0 ? Math.max(0, Math.min(dur, nowSec)) : 0;
    const pct = dur > 0 ? (clamped / dur) * 100 : 0;
    const fill = $('jam-progress-fill');
    if (fill) {
      fill.style.width = pct.toFixed(2) + '%';
      fill.classList.toggle('overdrive', overdrive);
    }
    const timeEl = $('jam-time');
    if (timeEl) timeEl.textContent = `${fmtClock(clamped)} / ${fmtClock(dur)}`;
  }

  function resetRun() {
    score = 0;
    streak = 0;
    maxStreak = 0;
    rock = 60;
    starPower = 0;
    overdrive = false;
    counts = { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
    accSum = 0;
    judged = 0;
    heldLanes = [false, false, false, false];
    receptorFlash = [0, 0, 0, 0];
    shake = 0;
    particles = [];
    lastPopup = { text: '', color: '#fff', age: 9 };
    overdriveBannerAge = 9;
    finished = false;
    failedOut = false;
    buildChart();
    updateHud();
    updateProgressUi(0);
  }

  function updateHud() {
    const mult = multiplierFor(streak, overdrive);
    const acc = judged > 0 ? Math.round((accSum / judged) * 100) : 100;
    if ($('jam-score')) $('jam-score').textContent = Math.round(score).toLocaleString();
    if ($('jam-m-score')) $('jam-m-score').textContent = Math.round(score).toLocaleString();
    if ($('jam-streak')) $('jam-streak').textContent = String(streak);
    if ($('jam-acc')) $('jam-acc').textContent = acc + '%';
    if ($('jam-mult')) {
      $('jam-mult').textContent = mult + 'x';
      $('jam-mult').classList.toggle('overdrive', overdrive);
    }
    if ($('jam-m-mult')) {
      $('jam-m-mult').textContent = mult + 'x';
      $('jam-m-mult').classList.toggle('overdrive', overdrive);
    }
    if ($('jam-m-od')) {
      const mReady = !overdrive && starPower >= 50;
      $('jam-m-od').disabled = !mReady;
      $('jam-m-od').classList.toggle('ready', mReady);
      $('jam-m-od').classList.toggle('active', overdrive);
      $('jam-m-od').textContent = overdrive ? '2x ON' : mReady ? 'OVERDRIVE!' : `Star ${Math.floor(starPower)}%`;
    }
    if ($('jam-rock-fill')) {
      $('jam-rock-fill').style.height = Math.max(0, Math.min(100, rock)) + '%';
      $('jam-rock-fill').dataset.zone = rock >= 65 ? 'green' : rock >= 32 ? 'yellow' : 'red';
    }
    if ($('jam-star-fill')) {
      $('jam-star-fill').style.height = Math.max(0, Math.min(100, starPower)) + '%';
    }
    const odBtn = $('jam-overdrive-btn');
    if (odBtn) {
      const ready = !overdrive && starPower >= 50;
      odBtn.disabled = !ready;
      odBtn.classList.toggle('ready', ready);
      odBtn.classList.toggle('active', overdrive);
      odBtn.textContent = overdrive
        ? 'OVERDRIVE ACTIVE (2x)'
        : ready
          ? 'OVERDRIVE READY (Shift)'
          : `Star Power ${Math.floor(starPower)}%`;
    }
    if ($('jam-overlay')) {
      $('jam-overlay').classList.toggle('overdrive-on', overdrive);
    }
  }

  function spawnParticles(x, y, color, count = 16, power = 1) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.1 - Math.random() * Math.PI * 0.8;
      const spd = (110 + Math.random() * 240) * power;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        size: 2.5 + Math.random() * 4,
        color,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.32,
      });
    }
  }

  function laneScreenX(lane, tNorm, w, geom = null) {
    // tNorm: 0 at far horizon, 1 at hit line
    const { topW, botW } = geom || highwayGeom(w, canvas?.clientHeight || window.innerHeight);
    const hw = topW + (botW - topW) * tNorm;
    const left = w * 0.5 - hw * 0.5;
    return left + ((lane + 0.5) / 4) * hw;
  }

  function highwayGeom(w, h) {
    const touchEl = $('jam-touch-pads');
    const touchVisible = Boolean(touchEl && getComputedStyle(touchEl).display !== 'none');
    const topY = touchVisible ? h * 0.14 : h * 0.16;
    const hitY = touchVisible ? h * 0.69 : h * 0.84;
    const topW = Math.min(w * (touchVisible ? 0.36 : 0.22), 180);
    const botW = Math.min(w * (touchVisible ? 0.94 : 0.72), 560);
    return { topY, hitY, topW, botW, touchVisible };
  }

  function activateOverdrive() {
    if (!running || overdrive || starPower < 50) return false;
    overdrive = true;
    overdriveBannerAge = 0;
    lastPopup = { text: 'OVERDRIVE! 2x MULTIPLIER', color: '#2dd4bf', age: 0 };
    sky?.flash?.(0.75);
    onHueBurst?.('overdrive');
    if (prefs.sfx) sfx.overdrive();
    if (canvas) {
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      for (let l = 0; l < 4; l++) {
        spawnParticles(laneScreenX(l, 1, w), highwayGeom(w, h).hitY, '#2dd4bf', 14, 1.35);
      }
    }
    updateHud();
    return true;
  }

  function registerMiss(item = null, reason = 'MISS') {
    counts.MISS++;
    judged++;
    streak = 0;
    rock = Math.max(0, rock - (overdrive ? 4 : 8));
    shake = 1.0;
    lastPopup = { text: reason, color: '#fb7185', age: 0 };
    if (item?.note?.phraseId) {
      const ph = phraseState.get(item.note.phraseId);
      if (ph) ph.broken = true;
    }
    if (prefs.sfx) sfx.miss();
    if (!prefs.noFail && rock <= 0) {
      failedOut = true;
      finishRun(true);
      return;
    }
    updateHud();
  }

  function handleLaneDown(lane) {
    if (!running || finished) return;
    heldLanes[lane] = true;
    receptorFlash[lane] = 1.0;
    const nowSong = player.current + prefs.offsetMs / 1000;
    const winSec = chart.config.windowMs / 1000;

    // Find closest pending note in this lane within timing window
    let best = null;
    let bestAbs = Infinity;
    for (const st of states) {
      if (st.status !== 'pending' || st.note.lane !== lane) continue;
      const d = st.note.time - nowSong;
      if (d > winSec) break;
      const abs = Math.abs(d);
      if (abs <= winSec && abs < bestAbs) {
        best = st;
        bestAbs = abs;
      }
    }

    if (!best) {
      // Stray tap penalty only if player actually has an active song running past 0.4s
      if (nowSong > 0.4) registerMiss(null, 'MISS');
      return;
    }

    const res = scoreHit((best.note.time - nowSong) * 1000, prefs.difficulty);
    if (!res) {
      registerMiss(best, 'MISS');
      return;
    }

    streak++;
    if (streak > maxStreak) maxStreak = streak;
    const mult = multiplierFor(streak, overdrive);
    score += res.points * mult;
    counts[res.judgment]++;
    accSum += res.accuracy;
    judged++;
    rock = Math.min(100, rock + res.rock * (overdrive ? 1.5 : 1));
    best.status = best.note.duration > 0 ? 'holding' : 'hit';

    if (best.note.phraseId > 0) {
      const ph = phraseState.get(best.note.phraseId);
      if (ph && !ph.broken) {
        ph.hit++;
        if (ph.hit >= ph.total) {
          starPower = Math.min(100, starPower + 28);
          lastPopup = { text: 'STAR PHRASE! +POWER', color: '#2dd4bf', age: 0 };
          sky?.flash?.(0.45);
          onHueBurst?.('star');
          if (prefs.sfx) sfx.starPhrase();
        }
      }
    }

    if (lastPopup.age > 0.04 || lastPopup.text !== 'STAR PHRASE! +POWER') {
      const pColor =
        res.judgment === 'PERFECT' ? '#5eead4' : res.judgment === 'GREAT' ? '#e879f9' : '#fb923c';
      lastPopup = {
        text: streak > 0 && streak % 25 === 0 ? `${streak} NOTE STREAK!` : res.judgment + '!',
        color: overdrive ? '#2dd4bf' : pColor,
        age: 0,
      };
    }

    if (canvas) {
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      const gx = laneScreenX(lane, 1, w);
      const gy = highwayGeom(w, h).hitY;
      const col = overdrive ? '#2dd4bf' : LANES[lane].color;
      spawnParticles(gx, gy, col, res.judgment === 'PERFECT' ? 20 : 12, res.judgment === 'PERFECT' ? 1.2 : 0.9);
    }
    if (res.judgment === 'PERFECT' && (best.note.lane === 0 || best.note.chord)) {
      sky?.flash?.(0.22);
    }
    updateHud();
  }

  function handleLaneUp(lane) {
    heldLanes[lane] = false;
    if (!running || finished) return;
    const nowSong = player.current + prefs.offsetMs / 1000;
    for (const st of states) {
      if (st.status === 'holding' && st.note.lane === lane) {
        // Release cleanly: keep hit credit (never punish early release with a streak break if held >40%)
        const end = st.note.time + st.note.duration;
        st.status = 'hit';
        st.holdEndDone = nowSong >= end - 0.14;
      }
    }
  }

  function finishRun(didFail = false) {
    if (finished) return;
    finished = true;
    running = false;
    stopPlayback();
    const totalNotes = Math.max(1, states.length);
    const hitCount = counts.PERFECT + counts.GREAT + counts.GOOD;
    const accuracy = judged > 0 ? accSum / totalNotes : 0;
    const fullCombo = !didFail && counts.MISS === 0 && hitCount === states.length && states.length > 0;
    const grade = didFail ? 'F' : gradeFor(accuracy, fullCombo);
    const starInfo = didFail ? { count: 0, gold: false } : starsFor(accuracy, fullCombo);

    const saved = didFail
      ? { isNewHigh: false, board: getLeaderboard(currentTitle(), prefs.difficulty) }
      : recordHighScore(currentTitle(), prefs.difficulty, {
          score,
          accuracy,
          maxStreak,
          grade,
          stars: starInfo.count,
          gold: starInfo.gold,
          fullCombo,
        });

    if (prefs.sfx) sfx.finish(!didFail && accuracy >= 0.7);
    renderResults({ didFail, accuracy, fullCombo, grade, starInfo, isNewHigh: saved.isNewHigh, board: saved.board });
    syncBestPreview();
  }

  function renderResults({ didFail, accuracy, fullCombo, grade, starInfo, isNewHigh, board }) {
    const panel = $('jam-results');
    if (!panel) return;
    $('jam-res-title').textContent = didFail
      ? 'Crowd Lost Energy'
      : fullCombo
        ? 'FULL COMBO!'
        : isNewHigh
          ? 'NEW HIGH SCORE!'
          : 'Song Complete';
    $('jam-res-grade').textContent = grade;
    $('jam-res-grade').classList.toggle('gold-grade', starInfo.gold || grade === 'S+');
    $('jam-res-stars').textContent = '★'.repeat(starInfo.count) + '☆'.repeat(5 - starInfo.count);
    $('jam-res-stars').classList.toggle('gold-stars', starInfo.gold);
    $('jam-res-score').textContent = Math.round(score).toLocaleString();
    $('jam-res-acc').textContent = Math.round(accuracy * 100) + '%';
    $('jam-res-streak').textContent = String(maxStreak);
    $('jam-res-breakdown').textContent =
      `${currentTitle()} · ${difficultyConfig(prefs.difficulty).label} — Perfect ${counts.PERFECT} · Great ${counts.GREAT} · Good ${counts.GOOD} · Miss ${counts.MISS}`;

    const list = $('jam-leaderboard');
    if (list) {
      list.replaceChildren(
        ...board.slice(0, 5).map((row, i) => {
          const li = document.createElement('li');
          const starStr = '★'.repeat(row.stars || 1);
          li.textContent = `#${i + 1}  ${row.score.toLocaleString()} pts · ${Math.round(row.accuracy * 100)}% · ${row.grade} · ${starStr}${row.fullCombo ? ' FC' : ''} · ${row.date}`;
          return li;
        }),
      );
    }
    panel.hidden = false;
  }

  async function startJam() {
    $('jam-start-card').hidden = true;
    $('jam-results').hidden = true;
    resetRun();
    seekTo(0);
    running = true;
    lastTickMs = performance.now();
    try {
      await startPlayback();
    } catch (err) {
      running = false;
      $('jam-start-card').hidden = false;
      notice(err.message || 'Could not start playback.');
    }
  }

  function openJam() {
    if (open) return;
    open = true;
    document.body.classList.add('jam-open');
    wasExpandedBeforeJam = document.body.classList.contains('expanded');
    if (!wasExpandedBeforeJam) $('expand')?.click();
    stopPlayback();
    $('jam-overlay').hidden = false;
    $('jam-start-card').hidden = false;
    $('jam-results').hidden = true;
    $('jam-song-title').textContent = currentTitle();
    resetRun();
    resizeCanvas();
  }

  function closeJam() {
    if (!open) return;
    open = false;
    document.body.classList.remove('jam-open');
    running = false;
    finished = false;
    overdrive = false;
    stopPlayback();
    $('jam-overlay').hidden = true;
    if (!wasExpandedBeforeJam && document.body.classList.contains('expanded')) {
      $('expand')?.click();
    }
  }

  function drawHighway(nowMs) {
    if (!open || !canvas || !ctx2d || !chart) return;
    resizeCanvas();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.width / dpr;
    const h = canvas.height / dpr;
    const dt = lastTickMs ? Math.min(0.08, Math.max(0.004, (nowMs - lastTickMs) / 1000)) : 0.016;
    lastTickMs = nowMs;

    const nowSong = player.current + prefs.offsetMs / 1000;
    const look = chart.config.lookaheadSec;
    const winSec = chart.config.windowMs / 1000;

    // Gameplay simulation step while running
    if (running && !finished) {
      if (overdrive) {
        starPower = Math.max(0, starPower - dt * 9.5);
        if (starPower <= 0) {
          overdrive = false;
          updateHud();
        }
      }
      for (const st of states) {
        if (st.status === 'pending' && nowSong > st.note.time + winSec) {
          st.status = 'missed';
          registerMiss(st, 'MISS');
          if (finished) break;
        } else if (st.status === 'holding') {
          const end = st.note.time + st.note.duration;
          if (heldLanes[st.note.lane] && nowSong <= end) {
            const mult = multiplierFor(streak, overdrive);
            score += dt * 130 * mult;
            if (st.note.star || !overdrive) {
              starPower = Math.min(100, starPower + dt * (st.note.star ? 8 : 2.2));
            }
            receptorFlash[st.note.lane] = Math.max(receptorFlash[st.note.lane], 0.85);
            if (Math.random() < 0.45) {
              const gx = laneScreenX(st.note.lane, 1, w);
              const gy = highwayGeom(w, h).hitY;
              spawnParticles(gx, gy, overdrive ? '#2dd4bf' : LANES[st.note.lane].glow, 2, 0.7);
            }
          } else {
            st.status = 'hit';
            st.holdEndDone = nowSong >= end - 0.14;
          }
        }
      }
      updateHud();
      if (nowSong >= chart.duration - 0.12 || (!player.playing && nowSong >= chart.duration - 0.35)) {
        finishRun(false);
      }
    }

    // Decay visual timers
    shake *= Math.exp(-dt * 14);
    lastPopup.age += dt;
    overdriveBannerAge += dt;
    for (let i = 0; i < 4; i++) receptorFlash[i] *= Math.exp(-dt * 11);

    ctx2d.save();
    ctx2d.scale(dpr, dpr);
    ctx2d.clearRect(0, 0, w, h);

    const sx = (Math.random() - 0.5) * shake * 12;
    const sy = (Math.random() - 0.5) * shake * 7;
    ctx2d.translate(sx, sy);

    const geom = highwayGeom(w, h);
    const { topY, hitY, topW, botW, touchVisible } = geom;
    const botY = h * 0.95;
    const botExtendW = botW + (botW - topW) * ((botY - hitY) / (hitY - topY));

    // Perspective mapping helper (quadratic depth curve for classic arcade rhythm highway)
    const project = (timeDiff) => {
      const linear = 1 - timeDiff / look; // 0 at horizon, 1 at hit line
      if (linear < -0.05 || linear > 1.25) return null;
      const p = Math.pow(Math.max(0, linear), 1.65);
      const y = topY + (hitY - topY) * p;
      const hw = topW + (botW - topW) * p;
      const scale = 0.34 + 0.66 * p;
      return { y, hw, p, scale };
    };

    // Translucent 3D highway deck
    ctx2d.beginPath();
    ctx2d.moveTo(w * 0.5 - topW * 0.5, topY);
    ctx2d.lineTo(w * 0.5 + topW * 0.5, topY);
    ctx2d.lineTo(w * 0.5 + botExtendW * 0.5, botY);
    ctx2d.lineTo(w * 0.5 - botExtendW * 0.5, botY);
    ctx2d.closePath();
    const deckGrad = ctx2d.createLinearGradient(0, topY, 0, botY);
    if (overdrive) {
      deckGrad.addColorStop(0, 'rgba(13, 62, 58, 0.34)');
      deckGrad.addColorStop(0.5, 'rgba(15, 74, 68, 0.72)');
      deckGrad.addColorStop(1, 'rgba(17, 94, 89, 0.86)');
    } else {
      deckGrad.addColorStop(0, 'rgba(18, 12, 30, 0.28)');
      deckGrad.addColorStop(0.45, 'rgba(22, 14, 36, 0.70)');
      deckGrad.addColorStop(1, 'rgba(18, 12, 30, 0.88)');
    }
    ctx2d.fillStyle = deckGrad;
    ctx2d.fill();

    // Glowing highway side rails
    ctx2d.lineWidth = overdrive ? 3.5 : 2;
    ctx2d.strokeStyle = overdrive ? 'rgba(45, 212, 191, 0.92)' : 'rgba(217, 70, 239, 0.62)';
    ctx2d.beginPath();
    ctx2d.moveTo(w * 0.5 - topW * 0.5, topY);
    ctx2d.lineTo(w * 0.5 - botExtendW * 0.5, botY);
    ctx2d.moveTo(w * 0.5 + topW * 0.5, topY);
    ctx2d.lineTo(w * 0.5 + botExtendW * 0.5, botY);
    ctx2d.stroke();

    // Inner lane dividers
    ctx2d.lineWidth = 1;
    ctx2d.strokeStyle = overdrive ? 'rgba(94, 234, 212, 0.28)' : 'rgba(255, 255, 255, 0.14)';
    for (let l = 1; l < 4; l++) {
      const f = l / 4 - 0.5;
      ctx2d.beginPath();
      ctx2d.moveTo(w * 0.5 + topW * f, topY);
      ctx2d.lineTo(w * 0.5 + botExtendW * f, botY);
      ctx2d.stroke();
    }

    // Scrolling beat & measure lines
    for (const b of chart.beats) {
      const diff = b.time - nowSong;
      if (diff < -0.15 || diff > look) continue;
      const pr = project(diff);
      if (!pr) continue;
      ctx2d.strokeStyle = b.measure
        ? overdrive
          ? 'rgba(94, 234, 212, 0.52)'
          : 'rgba(255, 255, 255, 0.34)'
        : 'rgba(255, 255, 255, 0.1)';
      ctx2d.lineWidth = b.measure ? 1.8 : 1;
      ctx2d.beginPath();
      ctx2d.moveTo(w * 0.5 - pr.hw * 0.5, pr.y);
      ctx2d.lineTo(w * 0.5 + pr.hw * 0.5, pr.y);
      ctx2d.stroke();
    }

    // Hit line receptors (SPACE, I, O, P)
    ctx2d.strokeStyle = overdrive ? 'rgba(45, 212, 191, 0.74)' : 'rgba(255, 255, 255, 0.32)';
    ctx2d.lineWidth = 2;
    ctx2d.beginPath();
    ctx2d.moveTo(w * 0.5 - botW * 0.5, hitY);
    ctx2d.lineTo(w * 0.5 + botW * 0.5, hitY);
    ctx2d.stroke();

    for (let l = 0; l < 4; l++) {
      const lane = LANES[l];
      const cx = laneScreenX(l, 1, w, geom);
      const rx = (botW / 4) * (touchVisible ? 0.31 : 0.36);
      const ry = rx * 0.42;
      const pressed = heldLanes[l] || receptorFlash[l] > 0.15;
      const col = overdrive ? '#2dd4bf' : lane.color;

      ctx2d.save();
      ctx2d.translate(cx, hitY + (heldLanes[l] ? 3 : 0));
      if (pressed) {
        ctx2d.shadowColor = col;
        ctx2d.shadowBlur = 18;
      }
      ctx2d.beginPath();
      ctx2d.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx2d.fillStyle = pressed ? col : 'rgba(24, 16, 38, 0.88)';
      ctx2d.globalAlpha = pressed ? 0.55 + receptorFlash[l] * 0.45 : 0.9;
      ctx2d.fill();
      ctx2d.globalAlpha = 1;
      ctx2d.lineWidth = pressed ? 3 : 2;
      ctx2d.strokeStyle = col;
      ctx2d.stroke();

      // Key badge below receptor (hidden on touch devices where touch pads sit directly below)
      if (!touchVisible) {
        const keyLabel = activeLayout().labels[l] || lane.label;
        ctx2d.shadowBlur = 0;
        ctx2d.font = `700 ${keyLabel.length > 1 ? 11 : 13}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillStyle = pressed ? '#ffffff' : 'rgba(235, 240, 255, 0.82)';
        ctx2d.fillText(keyLabel, 0, ry + 18);
      }
      ctx2d.restore();
    }

    // Chord connector bars first (behind note gems)
    const chordGroups = new Map();
    for (const st of states) {
      if (st.status !== 'pending' || !st.note.chord) continue;
      const diff = st.note.time - nowSong;
      if (diff < -winSec || diff > look) continue;
      if (!chordGroups.has(st.note.chordGroup)) chordGroups.set(st.note.chordGroup, []);
      chordGroups.get(st.note.chordGroup).push(st.note);
    }
    for (const grp of chordGroups.values()) {
      if (grp.length < 2) continue;
      const pr = project(grp[0].time - nowSong);
      if (!pr) continue;
      const xs = grp.map((n) => w * 0.5 - pr.hw * 0.5 + ((n.lane + 0.5) / 4) * pr.hw);
      ctx2d.strokeStyle = overdrive ? 'rgba(45, 212, 191, 0.74)' : 'rgba(255, 255, 255, 0.55)';
      ctx2d.lineWidth = Math.max(2, 4 * pr.scale);
      ctx2d.beginPath();
      ctx2d.moveTo(Math.min(...xs), pr.y);
      ctx2d.lineTo(Math.max(...xs), pr.y);
      ctx2d.stroke();
    }

    // Sustain tails & note gems
    for (const st of states) {
      if (st.status === 'hit' || st.status === 'missed') continue;
      const n = st.note;
      const startDiff = n.time - nowSong;
      const endDiff = n.time + n.duration - nowSong;
      if (endDiff < -winSec || startDiff > look) continue;

      const laneInfo = LANES[n.lane];
      const baseColor = overdrive ? '#2dd4bf' : n.star ? '#2dd4bf' : laneInfo.color;
      const glowColor = overdrive ? '#ccfbf1' : n.star ? '#99f6e4' : laneInfo.glow;

      // Draw sustain tail ribbon
      if (n.duration > 0) {
        const clampedStart = st.status === 'holding' ? 0 : Math.max(0, startDiff);
        const clampedEnd = Math.min(look, endDiff);
        const pHead = project(clampedStart);
        const pTail = project(clampedEnd);
        if (pHead && pTail && pHead.y > pTail.y) {
          const xHead = w * 0.5 - pHead.hw * 0.5 + ((n.lane + 0.5) / 4) * pHead.hw;
          const xTail = w * 0.5 - pTail.hw * 0.5 + ((n.lane + 0.5) / 4) * pTail.hw;
          const wHead = (pHead.hw / 4) * (st.status === 'holding' ? 0.24 : 0.16);
          const wTail = (pTail.hw / 4) * 0.14;
          ctx2d.save();
          if (st.status === 'holding') {
            ctx2d.shadowColor = glowColor;
            ctx2d.shadowBlur = 16;
          }
          ctx2d.beginPath();
          ctx2d.moveTo(xHead - wHead, pHead.y);
          ctx2d.lineTo(xHead + wHead, pHead.y);
          ctx2d.lineTo(xTail + wTail, pTail.y);
          ctx2d.lineTo(xTail - wTail, pTail.y);
          ctx2d.closePath();
          ctx2d.fillStyle = st.status === 'holding' ? glowColor : baseColor;
          ctx2d.globalAlpha = st.status === 'holding' ? 0.88 : 0.55;
          ctx2d.fill();
          ctx2d.restore();
        }
      }

      // Draw note gem head
      if (st.status === 'pending') {
        const pr = project(startDiff);
        if (!pr) continue;
        const cx = w * 0.5 - pr.hw * 0.5 + ((n.lane + 0.5) / 4) * pr.hw;
        const rx = (pr.hw / 4) * 0.35;
        const ry = rx * 0.44;

        ctx2d.save();
        ctx2d.translate(cx, pr.y);
        ctx2d.shadowColor = baseColor;
        ctx2d.shadowBlur = n.star ? 18 * pr.scale : 11 * pr.scale;

        if (n.star) {
          // Star-power phrase gem!
          ctx2d.beginPath();
          for (let i = 0; i < 10; i++) {
            const ang = (i * Math.PI) / 5 - Math.PI / 2;
            const rad = i % 2 === 0 ? rx * 1.05 : rx * 0.48;
            const px = Math.cos(ang) * rad;
            const py = Math.sin(ang) * rad * 0.62;
            if (i === 0) ctx2d.moveTo(px, py);
            else ctx2d.lineTo(px, py);
          }
          ctx2d.closePath();
          ctx2d.fillStyle = '#2dd4bf';
          ctx2d.fill();
          ctx2d.lineWidth = 2 * pr.scale;
          ctx2d.strokeStyle = '#ffffff';
          ctx2d.stroke();
        } else {
          ctx2d.beginPath();
          ctx2d.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx2d.fillStyle = baseColor;
          ctx2d.fill();
          ctx2d.lineWidth = 2.2 * pr.scale;
          ctx2d.strokeStyle = glowColor;
          ctx2d.stroke();

          // Glossy inner core
          ctx2d.beginPath();
          ctx2d.ellipse(0, -ry * 0.16, rx * 0.46, ry * 0.42, 0, 0, Math.PI * 2);
          ctx2d.fillStyle = 'rgba(255, 255, 255, 0.72)';
          ctx2d.fill();
        }
        ctx2d.restore();
      }
    }

    // Particles
    const alive = [];
    for (const pt of particles) {
      pt.life += dt;
      if (pt.life >= pt.maxLife) continue;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 420 * dt;
      const alpha = 1 - pt.life / pt.maxLife;
      ctx2d.save();
      ctx2d.globalAlpha = alpha;
      ctx2d.fillStyle = pt.color;
      ctx2d.shadowColor = pt.color;
      ctx2d.shadowBlur = 10;
      ctx2d.beginPath();
      ctx2d.arc(pt.x, pt.y, pt.size * alpha, 0, Math.PI * 2);
      ctx2d.fill();
      ctx2d.restore();
      alive.push(pt);
    }
    particles = alive;

    // Floating timing / streak popup
    if (lastPopup.age < 0.85 && lastPopup.text) {
      const a = 1 - lastPopup.age / 0.85;
      const rise = lastPopup.age * 38;
      ctx2d.save();
      ctx2d.globalAlpha = a;
      ctx2d.font = '800 24px system-ui, -apple-system, sans-serif';
      ctx2d.textAlign = 'center';
      ctx2d.fillStyle = lastPopup.color;
      ctx2d.shadowColor = lastPopup.color;
      ctx2d.shadowBlur = 16;
      ctx2d.fillText(lastPopup.text, w * 0.5, hitY - 76 - rise);
      ctx2d.restore();
    }

    // Update top-bar song progress strip & timestamp (always visible on desktop & mobile)
    updateProgressUi(running ? nowSong : 0);

    ctx2d.restore();
  }

  function wire() {
    const diffSel = $('jam-diff');
    if (diffSel) {
      diffSel.replaceChildren(...Object.values(DIFFICULTIES).map((d) => new Option(d.label, d.id)));
      diffSel.value = prefs.difficulty;
      diffSel.onchange = () => {
        prefs.difficulty = diffSel.value;
        savePrefs();
        if (open) {
          stopPlayback();
          running = false;
          $('jam-start-card').hidden = false;
          $('jam-results').hidden = true;
          resetRun();
        }
      };
    }

    const syncKeyLayoutUi = () => {
      const lay = activeLayout();
      const sel = $('jam-keys');
      if (sel) sel.value = lay.id;
      const pills = $('jam-layout-pills');
      if (pills) {
        for (const b of pills.children) {
          b.setAttribute('aria-pressed', String(b.dataset.layout === lay.id));
        }
      }
      const legendKeys = document.querySelectorAll('#jam-start-card .jam-keys-legend .jam-key kbd');
      legendKeys.forEach((el, idx) => {
        if (lay.labels[idx]) el.textContent = lay.labels[idx];
      });
      const odHint = $('jam-overdrive-hint');
      if (odHint) {
        odHint.innerHTML = lay.spaceOverdrive
          ? '<kbd>Space</kbd>, <kbd>Shift</kbd>, or <kbd>Enter</kbd>'
          : '<kbd>Shift</kbd> or <kbd>Enter</kbd>';
      }
    };

    const applyKeyLayout = (id) => {
      prefs.keyLayout = keyLayoutConfig(id).id;
      heldLanes = [false, false, false, false];
      savePrefs();
      syncKeyLayoutUi();
    };

    const keySel = $('jam-keys');
    if (keySel) {
      keySel.replaceChildren(...Object.values(KEY_LAYOUTS).map((k) => new Option(k.label, k.id)));
      keySel.onchange = () => applyKeyLayout(keySel.value);
    }

    const layoutPills = $('jam-layout-pills');
    if (layoutPills) {
      layoutPills.replaceChildren(
        ...Object.values(KEY_LAYOUTS).map((k) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'jam-layout-pill';
          b.dataset.layout = k.id;
          b.title = k.hint;
          b.textContent = k.label;
          b.onclick = () => applyKeyLayout(k.id);
          return b;
        }),
      );
    }
    syncKeyLayoutUi();

    const noFailEl = $('jam-nofail');
    if (noFailEl) {
      noFailEl.checked = prefs.noFail;
      noFailEl.onchange = () => {
        prefs.noFail = noFailEl.checked;
        savePrefs();
      };
    }

    const sfxEl = $('jam-sfx');
    if (sfxEl) {
      sfxEl.checked = prefs.sfx;
      sfxEl.onchange = () => {
        prefs.sfx = sfxEl.checked;
        savePrefs();
      };
    }

    const offEl = $('jam-offset');
    if (offEl) {
      offEl.value = String(prefs.offsetMs);
      $('jam-offset-val').textContent = (prefs.offsetMs > 0 ? '+' : '') + prefs.offsetMs + ' ms';
      offEl.oninput = () => {
        prefs.offsetMs = Number(offEl.value);
        $('jam-offset-val').textContent = (prefs.offsetMs > 0 ? '+' : '') + prefs.offsetMs + ' ms';
        savePrefs();
      };
    }

    $('jam-btn').onclick = () => (open ? closeJam() : openJam());
    $('jam-exit').onclick = () => closeJam();
    $('jam-play-btn').onclick = () => startJam();
    $('jam-restart').onclick = () => startJam();
    $('jam-replay').onclick = () => startJam();
    $('jam-back').onclick = () => closeJam();
    $('jam-overdrive-btn').onclick = () => activateOverdrive();
    if ($('jam-m-od')) $('jam-m-od').onclick = () => activateOverdrive();

    if ($('jam-share')) {
      $('jam-share').onclick = async () => {
        const diffLabel = difficultyConfig(prefs.difficulty).label;
        const totalNotes = Math.max(1, states.length);
        const accuracy = judged > 0 ? accSum / totalNotes : 0;
        const hitCount = counts.PERFECT + counts.GREAT + counts.GOOD;
        const fc = !failedOut && counts.MISS === 0 && hitCount === states.length && states.length > 0;
        const grade = failedOut ? 'F' : gradeFor(accuracy, fc);
        const starInfo = failedOut ? { count: 0, gold: false } : starsFor(accuracy, fc);
        const starsText = '★'.repeat(starInfo.count) + '☆'.repeat(5 - starInfo.count);
        const text =
          `Soundflight Jam Mode · ${currentTitle()} (${diffLabel})\n` +
          `Score: ${Math.round(score).toLocaleString()} · ${grade} · ${Math.round(accuracy * 100)}% · ${starsText}` +
          `${fc ? ' · FULL COMBO!' : ''} · Max Streak: ${maxStreak}\n` +
          `https://skeptacularapps.com/play/soundflight`;
        try {
          if (navigator.share) {
            await navigator.share({ title: 'Soundflight Jam Mode Score', text });
            notice('Shared score!');
          } else if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            const btn = $('jam-share');
            const prev = btn.textContent;
            btn.textContent = 'Copied!';
            setTimeout(() => {
              if (btn.textContent === 'Copied!') btn.textContent = prev;
            }, 1800);
            notice('Score copied to clipboard!');
          }
        } catch {
          /* ignore */
        }
      };
    }

    const activePointers = new Map();
    const padEls = document.querySelectorAll('.jam-pad[data-lane]');
    for (const pad of padEls) {
      const lane = Number(pad.dataset.lane);
      pad.addEventListener('pointerdown', (e) => {
        if (!open) return;
        e.preventDefault();
        try {
          pad.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        activePointers.set(e.pointerId, lane);
        pad.classList.add('pressed');
        handleLaneDown(lane);
      });
      const release = (e) => {
        if (!activePointers.has(e.pointerId)) return;
        const l = activePointers.get(e.pointerId);
        activePointers.delete(e.pointerId);
        const stillHeld = [...activePointers.values()].includes(l);
        if (!stillHeld) {
          pad.classList.remove('pressed');
          handleLaneUp(l);
        }
      };
      pad.addEventListener('pointerup', release);
      pad.addEventListener('pointercancel', release);
      pad.addEventListener('lostpointercapture', release);
    }

    // Capture keyboard events ahead of SoundFlight editor shortcuts while Jam Mode is open
    window.addEventListener(
      'keydown',
      (e) => {
        if (!open) return;
        if (e.target?.closest?.('input, select, textarea')) return;
        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeJam();
          return;
        }
        if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey && !e.repeat) {
          e.preventDefault();
          e.stopImmediatePropagation();
          startJam();
          return;
        }
        if (!running && !$('jam-start-card').hidden && (e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
          e.preventDefault();
          e.stopImmediatePropagation();
          startJam();
          return;
        }
        const isOverdriveKey =
          e.code === 'ShiftLeft' ||
          e.code === 'ShiftRight' ||
          e.code === 'Enter' ||
          e.code === 'KeyB' ||
          (e.code === 'Space' && activeLayout().spaceOverdrive);
        if (isOverdriveKey && !e.repeat) {
          if (running) {
            e.preventDefault();
            e.stopImmediatePropagation();
            activateOverdrive();
          }
          return;
        }
        const lane = laneForCode(e.code);
        if (lane !== undefined) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) handleLaneDown(lane);
        }
      },
      true,
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if (!open) return;
        const lane = laneForCode(e.code);
        if (lane !== undefined) {
          e.preventDefault();
          e.stopImmediatePropagation();
          handleLaneUp(lane);
        }
      },
      true,
    );
  }

  return {
    wire,
    get active() {
      return open;
    },
    tick(nowMs) {
      if (open) drawHighway(nowMs);
    },
    onSongEnd() {
      if (open && running && !finished) finishRun(false);
    },
    reloadSong() {
      if (!open) return;
      stopPlayback();
      running = false;
      $('jam-song-title').textContent = currentTitle();
      $('jam-start-card').hidden = false;
      $('jam-results').hidden = true;
      resetRun();
    },
  };
}
