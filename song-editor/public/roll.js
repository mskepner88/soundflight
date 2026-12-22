import { drums, pitch, clamp } from './song.js';
import { $, el, btn, tone } from './view.js';

const keys = 77,
  rowHeight = 18;
const snap = (v) => Math.round(v * 4) / 4;
export function piano({ section, track, selected, select, change, seek, center }) {
  const grid = $('grid'),
    roll = $('roll'),
    beats = section.bars * 4;
  const kit = track.inst === 'disco_drums';
  const pitches = kit
    ? Object.keys(drums).map(Number).reverse()
    : Array.from({ length: 128 }, (_, i) => 127 - i);
  const names = (m) => (kit ? drums[m] || 'Hat' : pitch(m));
  const notes = section.parts[track.id] || [],
    current = notes[selected];
  const split = document.body.classList.contains('split');
  const step = Math.max(split ? 7 : 12, (roll.clientWidth - keys) / beats / 4);
  const width = step * 4 * beats;
  grid.style.width = keys + width + 'px';
  grid.style.setProperty('--beat', step * 4 + 'px');
  grid.replaceChildren();
  const line = el('div');
  line.id = 'barline';
  line.style.marginLeft = keys + 'px';
  const beatAt = (e) =>
    clamp(snap((e.clientX - line.getBoundingClientRect().left) / step / 4), 0, beats - 0.25);
  line.onclick = (e) => seek(beatAt(e));
  for (let b = 0; b < section.bars; b++) {
    const mark = el('span', '', 'Bar ' + (b + 1));
    mark.style.left = b * step * 16 + 'px';
    line.append(mark);
  }
  grid.append(line);
  const rows = new Map();
  for (const m of pitches) {
    const row = el('div', 'keyrow' + (!kit && pitch(m).includes('#') ? ' black' : ''));
    const label = el('div', 'keys', names(m));
    label.style.width = keys + 'px';
    const surface = el('div', 'steps');
    surface.onclick = (e) => {
      const at = beatAt(e);
      change(() => {
        const part = (section.parts[track.id] ??= []);
        part.push({ at, midi: m, len: Math.min(kit ? 0.25 : 1, beats - at), v: 0.75 });
        select(part.length - 1);
      });
    };
    row.append(label, surface);
    rows.set(m, row);
    grid.append(row);
  }
  const cursor = el('div', 'head');
  cursor.id = 'roll-head';
  grid.append(cursor);
  notes.forEach((n, index) => {
    const node = btn('', null, 'note' + (selected === index ? ' sel' : ''));
    const m = rows.has(n.midi) ? n.midi : 42;
    const pos = pitches.indexOf(m);
    node.dataset.index = index;
    node.title = names(m) + ' · Beat ' + (n.at + 1) + ' · ' + n.len + ' beats';
    node.setAttribute('aria-label', node.title);
    node.style.left = keys + n.at * step * 4 + 'px';
    node.style.width = n.len * step * 4 - 1 + 'px';
    node.style.opacity = 0.55 + n.v * 0.45;
    const handle = el('b');
    node.append(handle);
    node.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      const resize = e.target === handle;
      let draft = { ...n };
      node.onpointermove = (move) => {
        const dx = snap((move.clientX - e.clientX) / step / 4);
        if (resize) {
          draft.len = clamp(n.len + dx, 0.25, beats - n.at);
          node.style.width = draft.len * step * 4 - 1 + 'px';
        } else {
          const dy = clamp(
            Math.round((move.clientY - e.clientY) / rowHeight),
            -pos,
            pitches.length - 1 - pos,
          );
          draft.midi = pitches[pos + dy];
          draft.at = clamp(n.at + dx, 0, beats - n.len);
          node.style.transform = 'translate(' + (draft.at - n.at) * step * 4 + 'px,' + dy * rowHeight + 'px)';
        }
      };
      node.onpointercancel = () => change(null);
      node.onpointerup = () => {
        select(index);
        if (draft.midi === n.midi && draft.at === n.at && draft.len === n.len) change(null);
        else change(() => Object.assign(n, draft));
      };
    };
    node.onclick = (e) => {
      if (!e.detail) {
        select(index);
        change(null);
      }
    };
    rows.get(m).append(node);
  });
  if (center) {
    const mid =
      current?.midi ?? (notes.length ? Math.round(notes.reduce((a, n) => a + n.midi, 0) / notes.length) : 60);
    roll.scrollTop = kit ? 0 : (127.5 - mid) * rowHeight - (roll.clientHeight - 23) / 2;
    roll.scrollLeft = 0;
  }
  $('pitch').replaceChildren(...pitches.map((m) => new Option(names(m), m)));
  for (const id of ['beat', 'pitch', 'length', 'velocity', 'delete-note']) $(id).disabled = !current;
  $('beat').value = current ? current.at + 1 : '';
  $('pitch').value = current?.midi ?? '';
  $('length').value = current?.len ?? '';
  $('velocity').value = current ? Math.round(current.v * 100) : '';
  $('beat').max = beats + 0.75;
  $('length').max = beats;
  const edit = (id, fn) => ($(id).onchange = () => change(() => fn(Number($(id).value))));
  edit('beat', (v) => (current.at = clamp(snap(v - 1), 0, beats - current.len)));
  edit('length', (v) => (current.len = clamp(snap(v), 0.25, beats - current.at)));
  edit('pitch', (v) => (current.midi = v));
  edit('velocity', (v) => (current.v = clamp(v, 1, 100) / 100));
  $('delete-note').onclick = () =>
    change(() => {
      notes.splice(selected, 1);
      select(-1);
    });
  return (local, follow) => {
    cursor.hidden = local < 0 || local >= beats;
    if (cursor.hidden) return;
    const x = local * step * 4;
    cursor.style.left = keys + x + 'px';
    if (follow && (x < roll.scrollLeft || x + keys - roll.scrollLeft > roll.clientWidth - 14))
      roll.scrollLeft = Math.max(0, x - 48);
  };
}
