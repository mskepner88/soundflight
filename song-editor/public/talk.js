// The talk bar: speak or type a world and a song, ask for changes, or tap a beat.
import { $, el } from './view.js';
import { time, layout } from './song.js';
import { describe } from './landscape.js';
import { build, revise, outline, useBeat } from './arrange.js';
import { readBeat, scaleBeat } from './tap.js';
import { record } from './listen.js';

const hint = 'Press Talk and describe a world, song, flyers, visuals, or camera change.';
const commands = [
  ['undo', /^(please )?(undo|go back|take (that|it) back)( (that|it|the last (one|change)))?( please)?$/],
  ['redo', /^(please )?(redo|put (that|it) back)( (that|it))?( please)?$/],
  ['play', /^(please )?(play|start)( (it|that|the song|the music|this))?( please)?$/],
  ['pause', /^(please )?(pause)( (it|that|the song|the music|playing))?( please)?$/],
  ['stop', /^(please )?(stop)( (it|that|the song|the music|playing))?( please)?$/],
  ['expand', /^(please )?(expand|full ?screen|maximize)( (the )?(flight|view|sky|world))?( please)?$/],
  ['show-editor', /^(please )?(show|open|back to)( the)? editor|exit full ?screen$/],
  ['split', /^(please )?(split|side by side)( view| layout)?$/],
  ['stacked', /^(please )?(stack|stacked)( view| layout)?$/],
  ['auto-pan-on', /^(please )?(turn on |start )?(auto ?pan|orbit|spin around|360( view)?)( on)?$/],
  ['auto-pan-off', /^(please )?(turn off |stop )(auto ?pan|panning|orbit|orbiting|spinning)$/],
  ['reset-view', /^(please )?(reset|center)( the)? (view|camera|angle)$/],
  ['all-flyers', /^(please )?(add |spawn |show )?all flyers$/],
  ['clear-flyers', /^(please )?(clear|remove)( all)? flyers|no flyers$/],
  ['record-video', /^(please )?(start )?record(ing)?( a)? video$/],
  ['stop-recording', /^(please )?stop record(ing)?( video)?$/],
];
const commandReplies = {
  undo: 'Undone.',
  redo: 'Put back.',
  play: 'Playing.',
  pause: 'Paused.',
  stop: 'Stopped.',
  expand: 'Expanded flight.',
  'show-editor': 'Showing editor.',
  split: 'Split view.',
  stacked: 'Stacked view.',
  'auto-pan-on': 'Auto pan on.',
  'auto-pan-off': 'Auto pan off.',
  'reset-view': 'Camera reset.',
  'all-flyers': 'All flyers active.',
  'clear-flyers': 'Cleared flyers.',
  'record-video': 'Recording video…',
  'stop-recording': 'Stopped video recording.',
};

export function talk(editor) {
  let mode = 'idle', // idle, opening, listening, reading, planning
    recorder,
    request,
    beat = null;
  const say = (text, error = false) => {
    $('heard').textContent = text;
    $('heard').classList.toggle('error', error);
  };
  function show(next) {
    mode = next;
    const listening = mode === 'listening',
      working = mode === 'reading' || mode === 'planning';
    $('mic').setAttribute('aria-pressed', listening);
    $('mic').disabled = working || mode === 'opening';
    $('mic-label').textContent = listening ? 'Done' : 'Talk';
    if (!listening) $('mic').style.setProperty('--level', 0);
    $('send').textContent = working ? 'Cancel' : 'Create';
    $('ask').disabled = listening || working;
    $('tap').disabled = mode !== 'idle';
    $('talk').classList.toggle('working', working);
  }

  // ---- Voice ----
  async function speak() {
    if (mode === 'listening') return recorder.done();
    if (mode !== 'idle') return;
    if (tapping) endTap();
    if (!navigator.mediaDevices?.getUserMedia) return say('This browser has no microphone access. You can type instead.', true);
    editor.pause();
    show('opening');
    say('Opening the microphone…');
    // Load the models while the person talks. A failure shows up when they are needed.
    fetch('./api/warm', { method: 'POST' }).catch(() => {});
    let pcm;
    try {
      pcm = await record({
        onStart(r) {
          recorder = r;
          show('listening');
          say('Listening. Press Done, or just stop talking.');
        },
        onLevel: (level) => $('mic').style.setProperty('--level', level.toFixed(3)),
      });
    } catch (error) {
      show('idle');
      return say(
        error.name === 'NotAllowedError'
          ? 'The microphone is blocked for this page. Allow it in the browser, or type instead.'
          : error.name === 'NotFoundError'
            ? 'No microphone was found. You can type instead.'
            : 'The microphone could not start. You can type instead.',
        true,
      );
    }
    if (!pcm) {
      show('idle');
      return say(hint);
    }
    show('reading');
    say('Reading what you said…');
    request = new AbortController();
    try {
      const response = await fetch('./api/hear', { method: 'POST', body: pcm, signal: request.signal });
      const { text, error } = await response.json();
      if (error) throw Error(error);
      if (!text) throw Error('I did not catch that. Try again a little closer to the microphone.');
      $('ask').value = text;
      show('idle');
      await create(text);
    } catch (error) {
      show('idle');
      say(request.signal.aborted ? 'Cancelled.' : error.message, !request.signal.aborted);
    }
  }

  // ---- Planning ----
  async function create(text) {
    const command = commands.find(([, re]) => re.test(text.toLowerCase().replace(/[^a-z ]/g, '').trim()));
    if (command) {
      const ok = editor.command(command[0]);
      $('ask').value = '';
      return say(ok ? commandReplies[command[0]] || 'Done.' : 'Nothing to change.');
    }
    show('planning');
    say('Thinking…');
    request = new AbortController();
    const signal = request.signal,
      song = editor.song(),
      ids = song.sections.map((s) => s.id);
    let plan;
    try {
      const response = await fetch('./api/plan', {
        method: 'POST',
        body: JSON.stringify({ text, current: outline(song), beat }),
        signal,
      });
      if (!response.ok) throw Error((await response.json()).error || 'Planning failed. Try again.');
      let rest = '';
      const decoder = new TextDecoder(),
        reader = response.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        rest += decoder.decode(value, { stream: !done });
        const lines = rest.split('\n');
        rest = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.error) throw Error(event.error);
          if (event.world) {
            // Fly there now. The song is still being written.
            editor.preview(event.world);
            say('Flying to: ' + event.world + '. Writing the song…');
          }
          if (event.writing) say('Writing ' + event.writing + '…');
          if (event.plan) plan = event.plan;
        }
        if (done) break;
      }
      if (!plan) throw Error('The plan did not finish. Try again.');
      say(finish(plan, text, ids));
      $('ask').value = '';
    } catch (error) {
      say(signal.aborted ? 'Cancelled. Nothing changed.' : error.message, !signal.aborted);
    } finally {
      editor.preview();
      show('idle');
    }
  }
  function finish(plan, text, ids) {
    const old = editor.song().world,
      extra = [];
    let result;
    if (plan.action === 'new' || (Array.isArray(plan.sections) && plan.sections.length > 1)) {
      const next = build(plan, text, beat);
      editor.replace(next);
      const viewNotes = plan.view && editor.applyView ? editor.applyView(plan.view) : [];
      beat = null;
      showBeat();
      result =
        next.title + ': ' + next.sections.length + ' sections, ' + time(layout(next).duration).split('.')[0] + ', ' +
        next.bpm + ' BPM in ' + next.plan.key + '.' + (viewNotes.length ? ' ' + viewNotes.join('. ') + '.' : '') +
        ' Press Play to hear it, or say what to change.';
    } else {
      // A new place, flyer, visual, mix, or view change does not need to interrupt the music.
      const light = !['bpm', 'key', 'feel', 'edit', 'insert', 'delete', 'beat'].some((k) => plan[k]);
      const done = editor.change((song) => revise(song, plan, text, ids), light);
      const viewNotes = plan.view && editor.applyView ? editor.applyView(plan.view) : [];
      const allDone = [...done, ...viewNotes];
      result = allDone.length
        ? allDone.join('. ') + '.'
        : 'Nothing changed. Try naming a world, flyer, instrument, visual, or camera change.';
    }
    const world = editor.song().world;
    if (world !== old && describe(world).fallback) extra.push('I cannot draw that place yet, so this is a general landscape.');
    if (/\b(sing(s|ing|er)?|vocals?|lyrics|rap(s|per|ping)?|choir)\b/i.test(text)) extra.push('It cannot sing yet, so this is instrumental.');
    const missing = /\b(guitars?|sax\w*|flutes?|trumpets?|trombones?|brass|horns?|harps?|harmonica|banjo|ukulele|accordion|clarinet)\b/i.exec(text);
    if (missing) extra.push('There is no ' + missing[1].toLowerCase() + ' sound yet. The lead synth is the closest for solos.');
    return [result, ...extra].join(' ');
  }

  // ---- Tapping a beat ----
  let tapping = false,
    taps = [],
    found = null;
  function startTap() {
    if (tapping) return endTap();
    if (mode !== 'idle') return;
    editor.pause();
    tapping = true;
    taps = [];
    found = null;
    $('tap').setAttribute('aria-pressed', true);
    $('tapper').hidden = false;
    $('talk').classList.add('tapping');
    drawTap();
    $('pad').focus({ preventScroll: true });
  }
  function endTap() {
    tapping = false;
    $('tap').setAttribute('aria-pressed', false);
    $('tapper').hidden = true;
    $('talk').classList.remove('tapping');
    $('tap').focus({ preventScroll: true });
  }
  function hit(at) {
    const gap = taps.length > 1 ? (taps.at(-1) - taps[0]) / (taps.length - 1) : 1000;
    // A long rest means a fresh try.
    if (taps.length && at - taps.at(-1) > Math.max(2200, gap * 3.5)) taps = [];
    taps.push(at);
    if (taps.length > 64) taps.shift();
    found = readBeat(taps);
    $('pad').classList.remove('hit');
    void $('pad').offsetWidth;
    $('pad').classList.add('hit');
    drawTap();
  }
  function drawTap() {
    $('beat-info').textContent = found
      ? found.bpm + ' BPM · ' + (found.steady ? 'steady beat' : found.bars === 1 ? 'one bar rhythm' : found.bars + ' bar rhythm')
      : taps.length
        ? 'Keep going, ' + Math.max(1, 4 - taps.length) + ' more'
        : 'Tap the rhythm you want, twice through or more';
    for (const id of ['beat-use', 'beat-half', 'beat-double']) $(id).disabled = !found;
    $('beat-clear').disabled = !taps.length;
    const steps = found?.steps || [];
    $('beat-steps').replaceChildren(
      ...Array.from({ length: (found?.bars || 1) * 16 }, (_, i) => {
        const cell = el('i', (steps.includes(i) ? 'on ' : '') + (i % 4 ? '' : 'beat'));
        return cell;
      }),
    );
  }
  function keepBeat() {
    if (!found) return;
    beat = found;
    endTap();
    editor.change((song) => useBeat(song, beat), false);
    showBeat();
    say(
      beat.steady
        ? 'Tempo set to ' + beat.bpm + ' BPM. Tap an uneven rhythm to shape the drums too.'
        : 'The drums and bass now follow your beat at ' + beat.bpm + ' BPM. Press Play to hear it.',
    );
  }
  function showBeat() {
    $('beat-chip').hidden = !beat;
    if (beat) $('beat-chip-text').textContent = 'Your beat, ' + beat.bpm + ' BPM, will be used in the next new song';
  }

  $('mic').onclick = speak;
  $('ask-form').onsubmit = (e) => {
    e.preventDefault();
    if (mode === 'reading' || mode === 'planning') return request.abort();
    const text = $('ask').value.trim();
    if (mode === 'idle' && text) create(text);
    else if (mode === 'idle') $('ask').focus();
  };
  $('tap').onclick = startTap;
  $('pad').onpointerdown = (e) => hit(e.timeStamp);
  $('beat-use').onclick = keepBeat;
  $('beat-clear').onclick = () => {
    taps = [];
    found = null;
    drawTap();
    $('pad').focus({ preventScroll: true });
  };
  for (const [id, factor] of [['beat-half', 0.5], ['beat-double', 2]])
    $(id).onclick = () => {
      found = scaleBeat(found, factor);
      drawTap();
    };
  $('beat-cancel').onclick = endTap;
  $('beat-drop').onclick = () => {
    beat = null;
    showBeat();
  };
  // While tapping, Space is only ever a tap, whatever has focus.
  for (const type of ['keydown', 'keyup'])
    document.addEventListener(
      type,
      (e) => {
        if (!tapping || document.querySelector('dialog[open]')) return;
        if (e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (type === 'keydown' && !e.repeat) hit(e.timeStamp);
        } else if (type === 'keydown' && e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          endTap();
        } else if (type === 'keydown' && e.key === 'Enter' && e.target.id === 'pad') {
          e.preventDefault();
          keepBeat();
        }
      },
      true,
    );
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input,select,textarea') || document.querySelector('dialog[open]')) return;
    if (e.key.toLowerCase() === 't') speak();
    if (e.key === 'Escape' && mode === 'listening') recorder.cancel();
  });
  show('idle');
  say(hint);
}
