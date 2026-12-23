# Soundflight Local · Review 2

This review candidate contains the flight studio and its separate song editor. Both render procedural worlds and synthesize instruments in a browser. They use separate projects and do not synchronize.

## Offline setup

Use Node.js 22 or newer with a WebGL 2 and Web Audio browser. Testing used Node 26.11.1. From this directory, the unit suite needs only Node. The studio also needs already available **three 0.172.0** and **ws 8.23.4**. The editor needs three. These packages are deliberately absent. Provide trusted packages in the normal Node module search path, for example an existing dependency directory via NODE_PATH. Without them, startup can fail with a missing module error. No installer or online fallback runs.

```sh
node --test test/*.test.mjs song-editor/test/*.test.mjs
node -p "require('three').REVISION"
node -p "require('ws/package.json').version"
node server/index.mjs
```

Expect 172 and 8.23.4 from the version checks. The studio prints its temporary loopback URL on startup. For the separate editor, run `node song-editor/serve.mjs` from this directory. For the voice-and-beat editor (**Talk** + **Tap a beat** + split 3D flight), run `cd song-editor-voice && npm start` (serves on `http://127.0.0.1:4797/`; see `song-editor-voice/README.md`). Use the URL printed by the intended process in a fresh browser profile. Both use OS-assigned ports. Stop each with Ctrl-C in its own terminal.

**Audio privacy warning**

The editor's autosave and .flight files retain original filenames and complete original audio, including trimmed-out material and muted tracks. Trimming changes playback only. Save a project copy before stopping the editor. A restart can use a new browser origin and lose access to the old autosave. The old data can remain on disk.

Both servers bind only to IPv4 loopback. The studio uses one HTTP server with a same-origin WebSocket for session updates. The editor serves static resources. Keep these experiments on a trusted single-user machine. They provide no account isolation. Local programs can impersonate browser requests. Do not expose them through a proxy or import untrusted projects.

## What to try

1. In the studio, press Play. In World, try “a river through pine forests at sunset” and choose Fly here. Descriptions seed terrain and select supported features. The view follows a preset path.
2. In Sound, try “only house organ, acid bass and 909 drums at 121 BPM”. Compose can start playback. Try “mute drums”, “slower” and Undo. Open Studio for mixer, piano roll, presets, visual settings and exports.
3. In the editor, the starter study is editable note data. New starts blank. Switch between Split, Stacked, and Expanded (`F`) views, pick quick worlds (`River`, `City`, `Canyon`, `Farm`) or describe custom scenery, arrange sections, add notes or import local audio/stems, customize per-track **Flight visuals** (role presets, custom colors, shapes, lanes, height, spectral/transient reactivity, and deep tuning), spawn animated 3D **Flying characters** (Unicorn, Caped Hero, Dragon, Phoenix, Starfighter, Sky Whale, Butterfly, UFO, or any free-text description), and drag/scroll on the sky to orbit 360° around your flyer (`R` or double-click to reset). Save copy writes a portable `.flight` project. The editor renders 44.1/48 kHz stereo mixes and aligned stems (with optional master delay compensation) plus MIDI.

The local composer matches words and control phrases to a finite vocabulary. It can ignore details, reject requests or apply only a subset, including in tutorials. It cannot invent arbitrary timbres, interpret open-ended prose reliably or recreate a reference song. No voice-command recognizer or hosted composer is included. Hum estimates pitch for synth notes. Record captures a user's own loop. Neither produces generated singing. Export tests check structure and selected signals. They establish no claim of full-song fidelity.

## Review 2 behavior

* End a hum or recording using its control to keep the result. Leaving Studio, closing the page or losing the studio connection cancels capture and discards unfinished input. A canceled permission prompt may remain visible until the browser resolves it. Late grants are released. A stalled count-in is canceled after 20 seconds.
* Use the Export menu in the visible studio tab that should create the file. Socket-triggered export is disabled. The former GET file endpoints now require a same-origin POST with the menu header. A trusted local program can imitate the request. Connected tabs still share musical state. Their private audio buffers stay separate.
* Studio imports check a 4 MiB UTF-8 JSON limit, session structure, note and effect ranges, nested takes, arrangement references and file-safe track identifiers before committing. Limits include 50–200 BPM, 1–16 bars, 32 tracks per state, 2,048 notes per track, 16,384 notes across all states, 64 sections per state, 256 arrangement entries and 32 takes. Unsupported extensions and oversized or inconsistent projects may be rejected, including projects created elsewhere. Keep original files and test copies first.
* WAV archive entries use flat, bounded names. Symbols can change and collisions gain numeric suffixes. This does not anonymize projects, recordings or exports.

## Data and devices

* The server keeps one shared in-memory studio session with recent prompts, edits and takes. Other tabs connected to it can see these. Restarting loses server state. Export a project to keep musical edits. Studio project JSON does not preserve tab-local recordings or custom sample bytes. The browser can retain world text and tutorial progress in local storage.
* H and V or the corresponding controls can request microphone access for humming or recording. Raw loop audio stays in the browser. Pitch events and note data go to the local studio. MIDI device discovery and output are optional. Selecting a device can send notes. No device is required for normal typed input.
* The editor autosaves one project in IndexedDB at its own origin. Its storage is independent of the studio. Use one editor tab, keep backups and clear the site's data after sensitive tests. Do not distribute browser data or exports with source.

## Optional local planner

The default `planSound(text)` in server/localPlanner.mjs returns null. For a private customization, replace its body with trusted, synchronous, offline JavaScript such as this example.

```js
if (text.toLowerCase() === 'glass garden') return { harmony: 'warm_pad', bpm: 96 };
return null;
```

Restart the studio and type “glass garden”. Quick controls take precedence. Other typed requests pass only trimmed text up to 2,000 JavaScript string units to the planner. Return null to use built-in rules or one plain edit object. See `choices` and `applyPlan` in server/composer.mjs for supported patches, chords, gains and note ranges. No command strings, URLs, module names or model choices are accepted as backend selection from the browser. No extra service is started. This source extension runs with Node's privileges and can block the event loop. It is not a sandbox. Review and retest any customization before use.

## Optional browser checks

With Playwright and its matching Chromium already available, run `node test/browser.mjs` and `node song-editor/test/browser.mjs` here. Tests use the installed playwright module or a trusted local module entry supplied through PLAYWRIGHT_PATH. They launch disposable loopback test instances, muted browsers and synthetic fixtures. They do not test physical devices or perceived output. See [notices and dependencies](NOTICES.md) before considering redistribution.
