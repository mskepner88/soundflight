import { time, layout, audible } from './song.js';
import { el, $, btn, paintNotes, tone, waveform } from './view.js';

export function timeline({ song, assets, section, track, choose, seek, mix }) {
  const grid = $('timeline'),
    panel = $('lanes'),
    map = layout(song);
  const { duration, sections, spb } = map;
  const rail = parseInt(getComputedStyle(grid).getPropertyValue('--rail'));
  const split = document.body.classList.contains('split');
  const min = Math.max(
    ...sections.map(
      ({ s }) => (Math.min(split ? 30 : 95, s.name.length * 6 + 12) * duration) / (s.bars * 4 * spb),
    ),
  );
  const width = Math.min(
    100000,
    Math.max(split ? 400 : 480, panel.clientWidth - rail, min) * Number($('zoom').value),
  );
  const px = (s) => (s * width) / duration;
  const old = [panel.scrollLeft, panel.scrollTop];
  grid.replaceChildren();
  grid.style.width = rail + width + 'px';
  function line(title, cls = '') {
    const row = el('div', 'line ' + cls),
      lane = el('div', 'lane');
    row.append(typeof title === 'string' ? el('div', 'corner', title) : title, lane);
    grid.append(row);
    lane.style.width = width + 'px';
    return lane;
  }
  const ruler = line('Song time', 'rulerline');
  ruler.id = 'ruler';
  const interval = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((v) => px(v) >= 64) || 900;
  for (let i = 0; i < duration; i += interval) {
    const mark = el('span', '', time(i));
    mark.style.left = px(i) + 'px';
    ruler.append(mark);
  }
  const cue = (e) =>
    seek(
      Math.min(duration, Math.max(0, ((e.clientX - ruler.getBoundingClientRect().left) * duration) / width)),
    );
  ruler.onpointerdown = (e) => {
    ruler.setPointerCapture(e.pointerId);
    cue(e);
  };
  ruler.onpointermove = (e) => {
    if (ruler.hasPointerCapture(e.pointerId)) cue(e);
  };
  const titles = line('Sections', 'sections');
  const place = (node, sec, len) => {
    node.style.left = px(sec) + 'px';
    node.style.width = px(len) + 'px';
  };
  for (const { s, sec, end } of sections) {
    const b = btn(s.name, () => choose(s, track, sec), section() === s ? 'current' : '');
    b.title = s.name + ' · ' + s.bars + ' bars';
    b.dataset.section = s.id;
    if (px(end - sec) < 56) b.classList.add('short');
    place(b, sec, end - sec);
    titles.append(b);
  }
  const active = new Set(audible(song));
  const indicators = new Map();
  for (const t of song.tracks) {
    const ctrl = el('div', 'track' + (t === track ? ' active' : ''));
    const pick = btn('', () => choose(section(), t), 'pick');
    pick.append(el('i'), el('span', '', t.name));
    pick.title = t.name;
    pick.setAttribute('aria-label', 'Edit ' + t.name);
    const volume = el('input');
    volume.type = 'range';
    volume.min = 0;
    volume.max = 120;
    volume.value = t.gain * 100;
    volume.setAttribute('aria-label', t.name + ' gain');
    volume.title = volume.value + '%';
    volume.oninput = () => (volume.title = volume.value + '%');
    volume.onchange = () => mix(() => (t.gain = Number(volume.value) / 100));
    ctrl.append(pick, volume);
    for (const [code, key, name] of [
      ['M', 'muted', 'Mute'],
      ['S', 'solo', 'Solo'],
    ]) {
      const toggle = btn(code, () => mix(() => (t[key] = !t[key])));
      toggle.title = name + ' ' + t.name;
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', t[key]);
      ctrl.append(toggle);
    }
    const lane = line(ctrl);
    lane.parentElement.style.setProperty('--tone', tone(t));
    indicators.set(t.id, ctrl);
    lane.onclick = (e) => {
      if (e.target === lane) cue(e);
    };
    function clip(sec, len, part, empty = false) {
      const selected = t === track && (!part || part === section());
      const b = btn(
        '',
        (e) =>
          choose(
            part || section(),
            t,
            !part && e.detail
              ? Math.max(0, ((e.clientX - ruler.getBoundingClientRect().left) * duration) / width)
              : sec,
          ),
        'clip' + (selected ? ' selected' : '') + (empty ? ' empty' : '') + (active.has(t) ? '' : ' silent'),
      );
      b.title = t.name + ' · ' + (part ? part.name : t.file) + ' · ' + time(sec);
      b.setAttribute('aria-label', b.title);
      b.dataset.track = t.id;
      if (part) b.dataset.part = part.id;
      place(b, sec, len);
      lane.append(b);
      if (empty) return;
      const canvas = el('canvas');
      canvas.width = Math.max(2, Math.min(8192, Math.ceil(px(len) * 2)));
      canvas.height = 58;
      b.append(canvas);
      return canvas;
    }
    if (t.audio) {
      const c = clip(t.start, t.length, null);
      waveform(c, assets.get(t.id).buffer, t.offset, t.length, null, tone(t));
    } else {
      const pitches = sections.flatMap(({ s }) => (s.parts[t.id] || []).map((n) => n.midi));
      const min = Math.min(...pitches) - 1,
        span = Math.max(5, Math.max(...pitches) - min + 2);
      for (const { s, sec, end } of sections) {
        const notes = s.parts[t.id] || [],
          canvas = clip(sec, end - sec, s, !notes.length);
        if (canvas) paintNotes(canvas, notes, s.bars * 4, min, span, tone(t));
      }
    }
  }
  const head = el('div', 'head');
  head.id = 'head';
  grid.append(head);
  panel.scrollLeft = old[0];
  panel.scrollTop = old[1];
  return {
    highlight() {
      const id = section().id;
      for (const title of titles.children) title.classList.toggle('current', title.dataset.section === id);
      for (const block of grid.querySelectorAll('.clip[data-part]')) {
        block.classList.toggle('selected', block.dataset.track === track.id && block.dataset.part === id);
      }
    },
    position(s, follow) {
      const x = px(s);
      head.style.left = rail + Math.min(width - 1, x) + 'px';
      if (follow && (x < panel.scrollLeft || x + rail - panel.scrollLeft > panel.clientWidth - 15))
        panel.scrollLeft = Math.max(0, x - 40);
    },
    hit(id) {
      const ctrl = indicators.get(id);
      if (ctrl)
        ctrl
          .querySelector('i')
          .animate([{ boxShadow: '0 0 12px 4px var(--tone)' }, { boxShadow: 'none' }], 250);
    },
  };
}
