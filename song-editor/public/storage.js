// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { validate } from './song.js';

// Length-prefixed UTF-8 manifest followed by the original bytes of each local recording.
export function pack(song, assets) {
  validate(song);
  const media = song.tracks
    .filter((t) => t.audio)
    .map((t) => {
      const blob = assets.get(t.id)?.blob;
      if (!blob?.size) throw Error('Missing local audio for ' + t.name);
      return blob;
    });
  const header = new TextEncoder().encode(
    JSON.stringify({ format: 'soundflight-1', song, sizes: media.map((b) => b.size) }),
  );
  const prefix = new DataView(new ArrayBuffer(4));
  prefix.setUint32(0, header.length);
  return new Blob([prefix, header, ...media], { type: 'application/octet-stream' });
}
export async function unpack(blob) {
  const bad = () => {
    throw Error('Incomplete or unsupported Soundflight file.');
  };
  if (blob.size < 4) bad();
  const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0);
  if (size > 16000000 || size + 4 > blob.size) bad();
  const { format, song, sizes } = JSON.parse(await blob.slice(4, size + 4).text());
  if (format !== 'soundflight-1' || !Array.isArray(sizes)) bad();
  validate(song);
  const tracks = song.tracks.filter((t) => t.audio);
  if (sizes.length !== tracks.length) bad();
  const assets = new Map();
  let offset = size + 4;
  for (const [i, t] of tracks.entries()) {
    const n = sizes[i];
    if (!Number.isSafeInteger(n) || n <= 0 || offset + n > blob.size) bad();
    assets.set(t.id, { blob: blob.slice(offset, offset + n) });
    offset += n;
  }
  if (offset !== blob.size) bad();
  return { song, assets };
}
let decodeCtx = null;
export async function decode(blob) {
  // Reuse one offline context for decoding so switching songs never leaks AudioContexts.
  if (!decodeCtx) decodeCtx = new OfflineAudioContext(2, 1, 44100);
  const data = await blob.arrayBuffer();
  const buffer = await decodeCtx.decodeAudioData(data);
  return { buffer, blob };
}
export async function openSong(blob) {
  const { song, assets } = await unpack(blob);
  for (const t of song.tracks.filter((t) => t.audio)) {
    const asset = await decode(assets.get(t.id).blob);
    if (Math.abs(asset.buffer.duration - t.duration) > 0.05) throw Error('Audio duration mismatch.');
    assets.set(t.id, asset);
  }
  return { song, assets };
}
export function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('soundflight-local-review-v2', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const access = (blob) =>
        new Promise((done, fail) => {
          const tx = request.result.transaction('projects', blob ? 'readwrite' : 'readonly');
          const store = tx.objectStore('projects');
          const op = blob ? store.put(blob, 'current') : store.get('current');
          tx.oncomplete = () => done(op.result);
          tx.onabort = () => fail(tx.error);
        });
      resolve({ read: () => access(), save: (blob) => access(blob) });
    };
  });
}
