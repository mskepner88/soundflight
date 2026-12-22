// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
// Offline quick controls adapted from Helium 3D Composer Studio.
function tempoTarget(command, current) {
  // Match whole requests only. Let the composer handle compound instructions.
  const words = command.replace(/^please /, '').replace(/,? please$/, '');
  const absolute = /^(?:set |change )?(?:the )?tempo (?:to )?(\d{2,3})(?: bpm)?$/.exec(words);
  if (absolute) {
    const target = Number(absolute[1]);
    return target >= 50 && target <= 200 ? target : null;
  }
  const normalized = words
    .replace(/^(a little bit|a little|a bit|slightly) (faster|slower)$/, '$2 $1')
    .replace(/^(slow|speed) (?:it|the (?:beat|music|song|track|tempo)) (down|up)\b/, '$1 $2')
    .replace(/^(slow down|speed up) the (?:beat|music|song|track|tempo)\b/, '$1');
  const match =
    /^(slow down|slower|speed up|faster)(?: (a little bit|a little|a bit|slightly|(?:by )?(\d{1,2}) bpm))?$/.exec(
      normalized,
    );
  if (!match) return null;
  const step = match[3] ? Number(match[3]) : match[2] ? 4 : 8;
  if (step) {
    const delta = match[1].startsWith('slow') ? -step : step;
    return Math.max(50, Math.min(200, current + delta));
  }
  return null;
}

export class QuickControls {
  constructor(session) {
    this.session = session;
  }
  quickControl(transcript) {
    const command = String(transcript)
      .trim()
      .toLowerCase()
      .replace(/^let['’]?s /, '')
      .replace(/[.!]+$/, '')
      .replace(/\s+/g, ' ');
    const { tracks, bpm } = this.session.state;
    const edit = (action, message) => () => {
      const result = action();
      return result.ok ? message : result.error;
    };
    if (/^(?:we want|add|play|give me) (?:some |a )?(?:disco )?chords$/.test(command)) {
      return edit(
        () => this.session.generateHarmony(command.includes('disco') ? { style: 'disco' } : {}),
        'Chords added.',
      );
    }
    if (/^(?:we want them to be kind of|make it) disco-?y?$/.test(command)) {
      return edit(() => this.session.setStyle({ style: 'disco', includeDrums: false }), 'Disco groove.');
    }
    if (/^d minor (?:7|seven),? (?:2|two) bars,? into f major (?:7|seven),? into g$/.test(command)) {
      return edit(
        () =>
          this.session.setProgression({
            key: 'D minor',
            chords: [{ chord: 'Dm7', bars: 2 }, 'Fmaj7', 'G'],
          }),
        'Dm7 › Fmaj7 › G',
      );
    }
    if (
      /^(?:can you change the chords to more like an organ sound\??|(?:switch|change) (?:the chords )?to (?:an )?organ)$/.test(
        command,
      ) &&
      tracks.harmony?.role === 'harmony'
    ) {
      return edit(() => this.session.setPatch({ track: 'harmony', instrument: 'organ' }), 'Organ on chords.');
    }
    if (
      /^add (?:an? )?(?:sparkling )?(?:arp|arpeggiator|arpeggiator type thing, sparkling on top of everything)$/.test(
        command,
      )
    ) {
      return edit(() => this.session.generateArp({}), 'Arpeggiator added.');
    }
    if (/^clean (?:up )?(?:the )?mix$/.test(command))
      return edit(() => this.session.cleanMix(), 'Clean mix applied.');
    if (command === 'undo' || command === 'redo') return edit(() => this.session[command](), command);
    const vocal = /^(dry|tune|harmony|vocoder) vocals?$/.exec(command);
    if (vocal)
      return edit(
        () =>
          this.session.setPatch({
            track: 'vocals',
            fx: { vocalMode: vocal[1] },
          }),
        'Vocal mode: ' + vocal[1],
      );
    const target = tempoTarget(command, bpm);
    if (target !== null) {
      return () => {
        if (bpm !== target) this.session.sessionControl({ bpm: target });
        return `Tempo ${target} BPM.`;
      };
    }
    if (
      /^(?:play|start|resume|pause|stop)(?: (?:the |your )?(?:music|song|track|playback))?$/.test(command)
    ) {
      const playing = !/^(pause|stop)/.test(command);
      return () => {
        this.session.sessionControl({ playing });
        return playing ? 'Playback started.' : 'Playback paused.';
      };
    }
    if (/^(?:add|try|play|bring in) (?:a |the |some )?(?:drums|drum ?beat)$/.test(command)) {
      if (tracks.drums && tracks.drums.role !== 'drums') return null;
      return () => {
        const result = this.session.generateDrums({});
        return `Drums playing (${result.drumKit}, ${result.noteCount} notes).`;
      };
    }
    if (/^(?:add|try|play|bring in) (?:a |the |some )?bass(?: ?line)?$/.test(command)) {
      if (tracks.bass && tracks.bass.role !== 'bass') return null;
      return () => {
        const result = this.session.generateBassline({ instrument: tracks.bass?.inst });
        return `Bass playing (${result.inst}, ${result.noteCount} notes).`;
      };
    }
    return null;
  }
}
