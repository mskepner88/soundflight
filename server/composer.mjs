// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { StudioSession } from './session.mjs';
import { QuickControls } from './quick.mjs';
import { planSound } from './localPlanner.mjs';

export const initialSound = 'Lo-fi Rhodes, synth bass, soft drums and sparkling arp at 92 BPM';
const choices = {
  style: ['ambient', 'disco', 'house', 'synthwave', 'funk', 'techno', 'lofi', 'hip-hop'],
  harmony: ['disco_piano', 'electric_piano', 'fm_rhodes', 'organ', 'juno_pad', 'warm_pad', 'disco_strings'],
  bass: ['slap_bass', 'acid_bass', 'synth_bass', 'disco_bass'],
  drums: ['909', '707', 'acoustic_disco'],
  arp: ['sparkle_arp'],
};
const roles = ['harmony', 'bass', 'drums', 'arp', 'topLine'];
function localPlan(text) {
  const t = text
    .toLowerCase()
    .replace(/baseline/g, 'bassline')
    .replace(/lo[ -]fi/g, 'lofi')
    .replace(/hip hop/g, 'hip-hop');
  const p = {};
  const style = choices.style.find((s) => t.includes(s));
  if (style) p.style = style;
  const key = t.match(/\b([a-g])([#b]?) (minor|major)\b/);
  if (key) p.key = key[1].toUpperCase() + key[2] + ' ' + key[3];
  const bpm = t.match(/\b(\d{2,3})\s*bpm\b/);
  if (bpm) p.bpm = Number(bpm[1]);
  else if (/\bslow\b/.test(t)) p.bpm = 78;
  else if (/\bfast\b/.test(t)) p.bpm = 138;
  const matches = {
    harmony: /\b(rhodes|piano|pads?|strings?|juno|organ|chords?|harmony|keys)\b/,
    bass: /\bbass(line)?\b/,
    drums: /\b(drums?|beat|percussion|909|707)\b/,
    arp: /\barp(eggi(o|ator))?s?\b/,
    topLine: /\b(lead|melody)\b/,
  };
  for (const [role, pattern] of Object.entries(matches)) {
    const hit = t.match(pattern);
    if (!hit) continue;
    const prefix = t
      .slice(0, hit.index)
      .split(/,|\band\b/)
      .pop();
    const op = prefix.match(/\b(no|without|mute|remove|unmute|solo|unsolo)\b/);
    if (op) {
      const action = ['unmute', 'solo', 'unsolo'].includes(op[1]) ? op[1] : 'mute';
      (p[action] ??= []).push(role);
    } else if (role === 'harmony') {
      p.harmony = /rhodes/.test(t)
        ? 'fm_rhodes'
        : /organ/.test(t)
          ? 'organ'
          : /string/.test(t)
            ? 'disco_strings'
            : /juno/.test(t)
              ? 'juno_pad'
              : /pad/.test(t)
                ? 'warm_pad'
                : /electric/.test(t)
                  ? 'electric_piano'
                  : 'disco_piano';
    } else if (role === 'bass') {
      p.bass = /slap|funk/.test(t)
        ? 'slap_bass'
        : /acid/.test(t)
          ? 'acid_bass'
          : /deep|synth|sub/.test(t)
            ? 'synth_bass'
            : 'disco_bass';
    } else if (role === 'drums')
      p.drums = /909|techno/.test(t) ? '909' : /707/.test(t) ? '707' : 'acoustic_disco';
    else if (role === 'arp') p.arp = 'sparkle_arp';
    else p.lead = [64, 67, 71, 74, 72, 67, 69, 62].map((midi, i) => [midi, i * 0.5, 0.4]);
    if (!op && /soft|gentle|quiet/.test(prefix)) (p.gains ??= {})[role] = 0.42;
  }
  if (/^(only |replace |start fresh)/.test(t)) p.replace = true;
  return p;
}

function applyPlan(session, p) {
  const draft = new StudioSession();
  draft.applyMusicalState(session.captureMusicalState());
  const labels = [];
  const check = (ok) => {
    if (!ok)
      throw Error('Unsupported musical values. No changes applied. Try 50–200 BPM or a different request.');
  };
  check(p && typeof p === 'object');
  for (const [k, values] of Object.entries(choices)) if (p[k] != null) check(values.includes(p[k]));
  if (p.replace === true) draft.sessionControl({ clearAll: true });
  if (p.style) {
    draft.setStyle({ style: p.style, includeDrums: false });
    labels.push(p.style);
    if (!Object.keys(draft.state.tracks).length && !p.harmony && !p.bass && !p.drums && !p.lead && !p.arp) {
      p.harmony = 'warm_pad';
      p.drums = 'acoustic_disco';
      p.bass = 'synth_bass';
    }
  }
  if (p.key || p.chords) {
    if (p.key) check(/^[A-G][b#]? (minor|major)$/.test(p.key));
    if (p.chords)
      check(
        Array.isArray(p.chords) &&
          p.chords.length <= 16 &&
          p.chords.every((c) => typeof c === 'string' && /^[A-G][#b]?[a-zA-Z0-9#/+()-]{0,12}$/.test(c)),
      );
    draft.setProgression({ key: p.key, chords: p.chords || [] });
    labels.push(p.key || p.chords.join(' '));
  }
  if (p.bpm != null) {
    check(Number.isInteger(p.bpm) && p.bpm >= 50 && p.bpm <= 200);
    draft.sessionControl({ bpm: p.bpm });
    labels.push(p.bpm + ' BPM');
  }
  if (p.harmony) draft.generateHarmony({ instrument: p.harmony });
  if (p.bass) draft.generateBassline({ instrument: p.bass });
  if (p.drums) draft.generateDrums({ drumKit: p.drums });
  if (p.arp) draft.generateArp({});
  for (const role of roles.slice(0, 4))
    if (p[role]) labels.push(p[role].replaceAll('_', ' ') + (role === 'drums' ? ' drums' : ''));
  if (p.lead) {
    check(Array.isArray(p.lead) && p.lead.length > 0 && p.lead.length <= 128);
    const notes = p.lead.map((n) => {
      check(
        Array.isArray(n) &&
          n.length === 3 &&
          n.every(Number.isFinite) &&
          n[0] >= 24 &&
          n[0] <= 105 &&
          n[1] >= 0 &&
          n[1] < 64 &&
          n[2] >= 0.125 &&
          n[2] <= 16,
      );
      return { midi: n[0], startBeat: n[1], durationBeats: n[2] };
    });
    draft.transcribeVocalMelody({ notes });
    labels.push('synth lead');
  }
  for (const action of ['mute', 'unmute', 'solo', 'unsolo']) {
    if (p[action] == null) continue;
    check(Array.isArray(p[action]));
    for (const track of p[action]) {
      check(roles.includes(track));
      if (!draft.state.tracks[track]) continue;
      draft.setPatch({ track, [action.includes('solo') ? 'solo' : 'muted']: !action.startsWith('un') });
      labels.push(action + ' ' + track);
    }
  }
  for (const [track, gain] of Object.entries(p.gains || {})) {
    check(roles.includes(track) && Number.isFinite(gain) && gain >= 0 && gain <= 1);
    if (draft.state.tracks[track]) {
      draft.setPatch({ track, gain });
      labels.push(track + ' ' + Math.round(gain * 100) + '%');
    }
  }
  if (!labels.length) throw Error('No matching edit. Try “warm pads, deep bass and 909 drums at 112 BPM”.');
  const summary = labels.join(' · ');
  session.pushHistory(summary);
  session.applyMusicalState(draft.captureMusicalState());
  session.state.playing = true;
  session.logStreamEvent({ event: 'tool.call', intent: { action: 'music.prompt', summary } });
  session.emitState();
  return summary;
}

export async function compose(session, msg, planner = planSound) {
  if ((msg.composer != null && msg.composer !== 'local') || msg.model != null)
    throw Error('Only the local composer is available.');
  const text = String(msg.transcript || '')
    .trim()
    .slice(0, 2000);
  if (Array.isArray(msg.humNotes) && msg.humNotes.length) {
    session.transcribeVocalMelody({ notes: msg.humNotes });
    return { direct: true, response: 'Added hummed melody.' };
  }
  if (!text) throw Error('Enter a sound description.');
  const entry = session.logStreamEvent({
    event: 'voice.prompt',
    inst: 'Local',
    transcript: text,
  });
  session.setActivePromptEventId(entry.id);
  try {
    const quick = new QuickControls(session).quickControl(text);
    if (quick) return { direct: true, response: quick() };
    // An explicit, trusted code extension. Browser messages cannot select a module.
    const plan = planner(text) ?? localPlan(text);
    const allowed = ['replace', 'style', 'key', 'chords', 'bpm', 'harmony', 'bass',
      'drums', 'arp', 'lead', 'mute', 'unmute', 'solo', 'unsolo', 'gains'];
    if (!plan || Object.getPrototypeOf(plan) !== Object.prototype ||
        Object.keys(plan).some(k => !allowed.includes(k)) ||
        ('replace' in plan && typeof plan.replace !== 'boolean'))
      throw Error('Invalid local plan.');
    return { direct: true, response: applyPlan(session, structuredClone(plan)) };
  } finally {
    session.setActivePromptEventId(null);
  }
}
