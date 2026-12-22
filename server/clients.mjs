// Modified for the Soundflight local review edition. See NOTICES.md at the project root.
import { executeDawTool } from './mcp.mjs';
import { compose } from './composer.mjs';

// Only musical session updates are shared. Errors are private to the caller.
function send(client, encoded) {
  if (client.readyState !== 1) return;
  try { client.send(encoded); } catch { /* Closed while sending. Never redirect. */ }
}

export function attachClients(wss, session) {
  function broadcast(msg) {
    const encoded = JSON.stringify(msg);
    for (const client of wss.clients) {
      send(client, encoded);
    }
  }

  session.on('state', (snapshot) => broadcast({ type: 'state', data: snapshot }));
  session.on('stream', (event) => broadcast({ type: 'stream', data: event }));
  session.on('stream_update', (event) => broadcast({ type: 'stream_update', data: event }));

  wss.on('connection', (ws) => {
    send(ws, JSON.stringify({ type: 'state', data: session.getSnapshot() }));

    let busy = false;
    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'voice_prompt') {
        if (busy) return send(ws, JSON.stringify({ type: 'error', error: 'Finish the current prompt first.' }));
        busy = true;
        try {
          const res = await compose(session, msg);
          send(ws, JSON.stringify({ type: 'composer_reply', data: { ...res, transcript: msg.transcript } }));
        } catch (err) {
          send(ws, JSON.stringify({ type: 'error', error: err.message }));
        } finally {
          busy = false;
        }
      } else if (msg.type === 'pitch_preview') {
        // Log live hummed pitch rows into JSON_STREAM as they happen
        session.logStreamEvent({
          event: 'pitch.note',
          note: msg.note,
          dur: msg.dur,
          beat: msg.beat,
          hz: msg.hz,
        });
      } else if (msg.type === 'direct_tool') {
        // Direct manual UI controls (play/pause, mute, BPM, clear, mixer, piano roll, sections)
        try {
          const result = executeDawTool(session, msg.tool, msg.args || {});
          if (result?.ok === false) {
            send(ws, JSON.stringify({ type: 'error', error: result.error || 'Studio command failed.' }));
          }
        } catch (err) {
          send(ws, JSON.stringify({ type: 'error', error: err.message }));
        }
      } else if (msg.type === 'section_advance') {
        // Automatic arrangement playback advance from StudioAudioEngine (#6)
        try {
          if (session.state.playMode === 'arrangement' && msg.nextSection) {
            session.switchSection({
              name: msg.nextSection,
              arrangementIndex: msg.arrangementIndex,
              recordHistory: false,
            });
          }
        } catch {}
      }
    });
  });
}
