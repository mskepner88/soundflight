# Soundflight Song Editor (voice)

Describe a world and a song out loud and the editor builds both. This is a copy of `song-editor-next/` with a talk bar added. It has its own port (4797) and its own autosave.

## Talk to create

1. Press **Talk** (or T) and describe a place and a song. It stops when you pause, or press **Done**. You can also type and press **Create**.
2. The flight changes first. The song follows a few seconds later as ordinary notes you can edit.
3. Keep talking to change it: "make it night in a city", "just piano right before the chorus", "add strings to the outro", "bigger chorus", "slower", "undo that". Only the parts you mention are rewritten. Changing a section's length, chords or intensity rewrites that section, including hand edits in it.
4. **Tap a beat** turns the space bar into a drum. Tap the rhythm twice or more, check the readout, use **Half** or **Double** if the tempo was heard at the wrong speed, then **Use this beat**. The drums and bass follow it. Even taps set only the tempo. The beat also carries into the next new song.

A new song replaces the current one. Undo brings it back until the page is reloaded, so use Save copy for anything worth keeping.

### How it works

- `listen.py` keeps the installed Whisper `base.en` model loaded. Audio stays in memory and is never written to disk.
- `planner.mjs` asks the installed Ollama model `gemma4:26b-mlx` for a plan: scene, key, chords, sections and instruments. It uses about 17 GB of memory and unloads after 10 idle minutes.
- `public/arrange.js` applies a plan and ignores changes nobody asked for. `public/compose.js` writes the notes. `public/tap.js` reads taps.
- Both models run on this Mac. The page may only call its own server, and the server refuses other pages.

### Limits

No singing or lyrics. 4/4 time only. Twelve built-in sounds, so no guitar or brass. Scenery is limited to rivers, lakes, coast, forests, mountains, canyons, hills, deserts, farms and cities.

### Tests

`npm test` covers composing, follow-ups and tap reading. `node test/talk.mjs` uses a simulated microphone and stand-in models, so it needs neither Whisper nor Ollama.

## The editor

Combines the split view from `song-editor-split/` with the WAV export timing fix from `song-editor-latency/`. Those copies are unchanged. This one has its own port (4797) and browser database (`soundflight-next-v1`), so projects from another copy have to be brought in with **Save copy** and **Open**.

Run `npm start` in this folder, then open [the editor](http://127.0.0.1:4797/). This is a separate, loopback-only static server. It does not call either studio, Spark, a CLI or a model. No install is required. The vendored Three.js distribution, procedural landscape, synth patches and PCM/ZIP encoders come from the existing local Soundflight workspace. See LICENSE and public/vendor/LICENSE.

## Views and playback

- **Split** is the default on screens at least 1040 CSS pixels wide. The flight fills the left half below the header. The right side contains the transport, arrangement and editor. Scroll inside the arrangement or piano roll to navigate a longer song. On short screens, the whole score pane can scroll while the world and transport stay in place.
- **Stacked** puts the flight above the score. Narrow windows automatically stack and restore the wide-screen preference when widened. The preference is saved locally. This copy uses a separate port and database. To bring a project across, use **Open** with a saved `.flight` file.
- **Flight** or **Expand flight** hides the score. **Show editor** restores it. Outside data-entry fields, **F** toggles the flight and **Escape** returns. Switching layouts keeps the same audio context, clock and scene.
- Play follows the current section and keeps both playheads visible. Select an instrument for its piano roll. A recorded track shows its waveform and trim controls instead. The roll has no cursor during an audio-only tail. Changing sections during playback clears the previous note selection. Seeking and editing notes pause playback.

## First pass

1. The original **Afterglow** study opens paused on first use. It has 56 bars across eight sections and runs two minutes at 112 BPM. It is a test composition, unrelated to “Clarity”. Click Play only when ready. Space toggles playback and Stop rewinds. Click or drag the time ruler to cue. Playback ends after one pass and a two-second effects tail.
2. Choose **New** for a blank song. Change the song title and BPM at the top. **+ Audio / vocal** imports one or more local files as separate tracks, starting at zero. Use local WAV or another format supported by your browser. All decoding is local. The prototype has no file upload API.
3. Select an audio track to edit placement, trim in and length in seconds. Choose **Place at playhead** for alignment or **Use full file** to reset the trim. Imported tracks play once across section boundaries. They stay fixed in seconds when tempo or section order changes. The timeline extends to the longest recording automatically. **Extend to audio** optionally appends blank sections of up to eight bars each, ending at the next whole bar.
4. Click a section or instrument block to cue it. Rename, resize, insert, reorder, duplicate or delete sections. Shrinking asks before trimming notes. Each section owns its individual notes. Instrument patch, name, volume, mute and solo apply across sections. M and S toggle mute and solo. Click a track name to change the edited track without cueing.
5. Add notes by clicking cells. Drag notes to move or transpose, drag their right edges to resize, or edit pitch, starting beat, length in beats and velocity percentage below the grid. Beat 1 is the first beat in that section. Notes stop at the section edge except for synth release tails. The sixteenth-note grid is fixed. Use **Clear part** to empty one instrument in just one section. Undo and redo support 35 edits in memory. Seeking and score edits pause playback. Mix adjustments work during playback.
6. The world field uses Soundflight's procedural renderer. Click **River**, **City**, **Canyon** or **Farm** above the scene, or type a description and press **Fly here**. Try “mountain farm at sunset” or “city by a river at night”. Changing the world does not affect the music, and Undo restores the previous one. “Canyon”, “gorge”, “ravine” and “chasm” build steep, layered rock walls on both sides. The rock is red by default, and gray with words such as snowy, alpine, pine or granite. Farm and city words take priority over canyon. **F** expands or restores the flight. The camera moves independently of transport. Note hits use the playback clock. Imported track lights follow measured audio level, with no pitch or word recognition. WebGL 2 is needed for the view.
7. **Save copy** writes a portable .flight project with the arrangement and complete original imported audio bytes, including trimmed and muted media. **Open** restores it. Local autosave stores a single project in IndexedDB at this exact browser origin. Use one editing tab at a time. Save copies before replacing a project, switching browsers or clearing storage. Originals are untouched. Clearing a track in the editor does not erase any earlier backups.
8. **Export** respects mute, solo and gain. Stereo mix and individual aligned stems are 16-bit PCM and cover the full song. Choose 44.1 or 48 kHz, a 2 or 16 second effects tail, and whether to **Measure and compensate** the master delay (default) or **Leave unchanged**. Compensation measures the delay the master compressors add (528 frames at 44.1 kHz and 576 at 48 kHz in the tested browsers) and removes exactly that much from the start. It does not change live playback or the attack of the instruments. These settings do not affect MIDI. The ZIP contains only tracks with audible events. Each stem passes independently through master processing, so summing stems need not equal the compressed mix. MIDI format 1 includes tempo, section markers, note timings and track volumes, with approximate General MIDI patches. It omits recorded audio. No MIDI import, lyric alignment, vocal synthesis, stem separation, time stretching, tempo map or automatic song reconstruction is implemented.

## Scope and limits

- One tempo, 40–220 BPM, 4/4. Up to 64 bars per section, 256 sections, 48 tracks, 50,000 notes and an hour of layout. MIDI is limited to 15 pitched channels plus the shared drum channel. WAV rendering is capped at 20 minutes including the tail. Stem ZIPs are capped at 768 MiB of PCM. Solo groups for larger stem sets.
- One continuous clip per audio track. Import a file twice for two independent placements. Seeking into a sustained instrument note retriggers its envelope for the remaining duration. Drum samples already underway are skipped. Audio starts from the calculated source offset. Live synth polyphony is bounded. Rendering uses a continuous offline audio graph. Dense projects can consume substantial browser memory. Storage quota, decoder support and machine performance may lower practical limits.
- This editor uses the procedural flight and local instruments. The earlier prompt composer, live microphone workflow and tunnel remain in the other app. They are not dependencies of this editor.

## Reproduce the checks

- `npm run test:latency` checks export timing in Chromium, Firefox and WebKit at both sample rates. It reads `../song-editor/public` as the unmodified baseline. Name an engine to run just one, such as `node test/latency.mjs firefox`.
- `node test/worlds.mjs` checks the quick world buttons during playback, undo, reload, and their fit from 390 to 3840 pixels. `test/world.test.mjs` checks that canyon walls are tall and never reach the camera. Both run with the scripts below.
- `node test/dialog.mjs` checks the export settings through the real dialog. `npm run test:browser` runs it after the main browser test.
- `npm test` runs isolated Node tests with synthetic data, including a multi-minute placement, section copies, moves, trims, playback event planning, portable project integrity and independent MIDI parsing.
- `npm run test:browser` uses the already installed Playwright and Chromium. If the installed Playwright path changes, set PLAYWRIGHT_PATH to its existing index.mjs. This test starts an ephemeral loopback server, opens a disposable profile, limits page requests to that server, uses a silent sink plus zero output gain and browser mute, intercepts export blobs in memory and closes its own server. It checks split and stacked layouts from 390 to 3840 CSS pixels, saved preferences, switching views during playback, and the two playhead positions relative to the transport clock across a section boundary. These are browser measurements, which exclude physical audio and display latency. It also tests the two-minute WAV, real editor gestures, local synthesized WAV fixtures, storage reload, .flight reopening, silent playback, section changes, seeking, end behavior, flight events and exported mix, stems and MIDI. No user audio or comparison recording is used.
