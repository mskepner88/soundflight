// Speech to text and song planning, both on this Mac. Nothing here leaves 127.0.0.1.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ollama = 'http://127.0.0.1:11434/api/chat';
export const model = 'gemma4:26b-mlx';
const keep = '10m';

// ---- Listening ----
let worker;
function python() {
  // The interpreter that owns the installed whisper command.
  const command = execFileSync('/usr/bin/which', ['whisper'], { encoding: 'utf8' }).trim();
  const line = readFileSync(command, 'utf8').split('\n')[0];
  if (!line.startsWith('#!/')) throw Error('unexpected whisper command');
  return line.slice(2).trim();
}
function start() {
  if (worker) return worker;
  const waiting = [];
  let child;
  try {
    child = spawn(python(), ['-u', fileURLToPath(new URL('./listen.py', import.meta.url))], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
  } catch {
    throw Error('Whisper is not installed on this Mac. You can still type.');
  }
  const own = { child, waiting };
  worker = own;
  own.ready = new Promise((resolve, reject) => {
    const stop = () => {
      if (worker === own) worker = null;
      const error = Error('Whisper stopped. Try again, or type instead.');
      reject(error);
      for (const w of waiting.splice(0)) w.reject(error);
    };
    child.once('error', stop);
    child.once('close', stop);
    child.stdin.on('error', stop);
    createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.ready) return resolve();
      const next = waiting.shift();
      if (!next) return;
      if (msg.error) next.reject(Error('Whisper could not read that. Try again, or type instead.'));
      else next.resolve(msg.text);
    });
  });
  own.ready.catch(() => {});
  return own;
}
export async function hear(pcm) {
  const w = start();
  await w.ready;
  return new Promise((resolve, reject) => {
    w.waiting.push({ resolve, reject });
    const head = Buffer.alloc(4);
    head.writeUInt32BE(pcm.length);
    w.child.stdin.write(Buffer.concat([head, pcm]));
  });
}
export function stop() {
  worker?.child.kill();
  worker = null;
}
/** Loads both models while the person is still talking. */
export function warm() {
  try {
    start();
  } catch {
    /* Reported when speech arrives. */
  }
  fetch(ollama, {
    method: 'POST',
    body: JSON.stringify({ model, messages: [], keep_alive: keep }),
    signal: AbortSignal.timeout(60000),
  })
    .then((r) => r.arrayBuffer())
    .catch(() => {});
}

// ---- Planning ----
const rules = `You are the composer inside SoundFlight, an app where a person describes a place and a song by voice. You plan; the app writes the notes and draws the flight. Speech recognition may mishear words, so use the sensible meaning. Reply with one JSON object and nothing else.

Instruments, use only these names: pads, piano, keys (electric piano), organ, strings, bass, arpeggio, lead, drums.
Intensity, from least to most: quiet, soft, medium, strong, huge.
Feel, pick one: pop, ballad, rock, house, funk, hiphop, ambient, cinematic.
Places the app can draw: rivers, lakes, coast, forests, mountains, canyons, hills, deserts, farms, cities; with snow, fog, any time of day, and low or high flight.

FOR A NEW SONG reply:
{"action":"new","world":"...","title":"...","bpm":110,"key":"G major","feel":"pop","sections":[{"name":"Intro","bars":8,"intensity":"quiet","chords":["G","D","Em","C"],"playing":["pads"]}]}
- world comes first: one short scene in the person's own words for place, weather, time of day and flight. No music words in it. If they named no place, choose one that suits the mood.
- 5 to 8 sections of 4, 8 or 16 bars. 60 to 90 bars in total.
- 4 chords for each section that fit the key and mood. The chorus uses different chords from the verse. Minor keys for dark, sad or tense music. Use a 7th or sus chord where it helps.
- playing lists only what sounds in that section. Follow the build they describe exactly: who starts alone, what enters later, where it peaks. Use every instrument they name. A huge section has 5 to 8 instruments including lead and drums, unless they asked for less. A quiet section has 1 or 2.
- title: 2 to 4 words, specific to this scene.

FOR A CHANGE to the current song reply with only what they asked to change and leave every other key out:
{"action":"change","world":"...","bpm":120,"key":"A minor","feel":"funk","title":"...","flight":1.5,"beat":"clear","mix":{"drums":"down"},"edit":[{"section":3,"intensity":"huge","add":["strings"],"remove":["drums"],"only":["piano"],"chords":["Am","F","C","G"],"bars":16}],"insert":[{"after":4,"name":"Bridge","bars":8,"intensity":"soft","chords":["Em","C","G","D"],"playing":["piano"]}],"delete":[2]}
- section is the number shown in the current song, or "all". If several sections share the name they said, such as every chorus, edit each one.
- only means just those instruments and nothing else plays there. "Just piano" is only.
- bigger or more energy: raise intensity and add instruments. Calmer: lower it. To swap instruments use remove and add together.
- louder or quieter instrument for the whole song: mix with up, down, mute or unmute.
- a new place, weather or time of day: write the full new world, keeping the parts of the old one they did not change.
- flight is camera speed from 0 to 3. beat "clear" only if they want to drop the rhythm they tapped.

If they describe a whole new song or say start over, use new. If they adjust, add, remove, or refer to something in the current song, use change. A place on its own is a change of world.`;

// "Right before the chorus" is easy to misplace, so say which section that is.
export function places(text, current) {
  const lines = [],
    sections = current?.sections || [],
    base = (name) => String(name).toLowerCase().replace(/\b([ivx]+|\d+)\b/g, '').trim();
  for (const name of new Set(sections.map((s) => base(s.name)))) {
    if (!name) continue;
    const word = name.replace(/[^a-z0-9 -]/g, ''),
      all = sections.filter((s) => base(s.name) === name).map((s) => s.section);
    const near = (words) => new RegExp('\\b(?:' + words + ')\\s+(?:(?:the|every|each|first|last|second|final|big)\\s+)*' + word + '\\b', 'i').test(text);
    if (near('before|into|leading (?:up )?to|up to'))
      lines.push(`"before the ${name}" means section ${all.map((n) => n - 1).filter((n) => n > 0).join(' or ') || 'none, it comes first'}, not the ${name} itself.`);
    if (near('after|following')) lines.push(`"after the ${name}" means following section ${all.join(' or ')}.`);
  }
  return lines.length ? '\n' + lines.join('\n') : '';
}

export async function* plan(text, current, beat, signal) {
  const now = current
    ? 'Current song:\n' + JSON.stringify(current)
    : 'There is no song yet, so use action new.';
  const tapped = beat
    ? `\nThe person tapped their own beat at ${beat.bpm} BPM. For a new song use that bpm and choose a feel that suits it.`
    : '';
  const response = await fetch(ollama, {
    method: 'POST',
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      think: false,
      format: 'json',
      keep_alive: keep,
      options: { temperature: 0.5, num_predict: 2400, num_ctx: 8192 },
      messages: [
        { role: 'system', content: rules },
        { role: 'user', content: now + tapped + places(text, current) + '\n\nThe person said: ' + JSON.stringify(text) },
      ],
    }),
  }).catch((error) => {
    if (signal?.aborted) throw error;
    throw Error('Ollama is not running on this Mac. Open the Ollama app and try again.');
  });
  if (!response.ok)
    throw Error(
      response.status === 404
        ? 'The planning model ' + model + ' is not installed in Ollama.'
        : 'The planning model could not start. Try again.',
    );
  let rest = '',
    reply = '',
    world = false,
    seen = 0;
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    rest += decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.error) throw Error('The planning model stopped. Try again.');
      reply += msg.message?.content || '';
    }
    // The scene is written first, so the flight can change while the song is planned.
    const scene = !world && /"world"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(reply);
    if (scene) {
      world = true;
      yield { world: JSON.parse(scene[1]) };
    }
    const names = [...reply.matchAll(/"name"\s*:\s*"((?:[^"\\]|\\.)*)"/g)];
    if (names.length > seen) {
      seen = names.length;
      yield { writing: names.at(-1)[1] };
    }
  }
  let result;
  try {
    result = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw Error('The plan came back incomplete. Try again, or say it a little differently.');
  }
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw Error('The plan came back incomplete. Try again.');
  yield { plan: result };
}
