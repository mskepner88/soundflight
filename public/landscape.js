// Prompt interpretation is independent of rendering. Seed controls all spatial detail.
export const initialWorld = 'A winding river through pine forests and snowy mountains at sunset';
export function describe(text) {
  const t = text.toLowerCase().trim();
  let seed = 2166136261;
  for (const c of t) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const city =
    /\b(cit(y|ies)|urban|skyline|metropolis|skyscrapers?|downtown|cyberpunk|town|tokyo|manhattan|buildings?)\b/.test(
      t,
    );
  const farm = /farm|barn|fields?|crops?|wheat|pasture|rural|countryside|meadow/.test(t);
  const desert = /desert|dunes?|sand|canyon|arid|mars/.test(t);
  const mountains = /mountain|alpine|alps|peak|rocky|\bridge|cliff|canyon|valley/.test(t);
  const forest = /forest|pine|wood|tree|jungle|rainforest/.test(t);
  const water = /river|water|ocean|lake|canal|sea\b|coast|fjord|bay/.test(t);
  const fallback = !(city || farm || desert || forest || water || mountains || /hill/.test(t));
  const time = /night|moon|stars?|neon|midnight|dark|cyberpunk/.test(t)
    ? 'night'
    : /sunset|dusk|golden|evening|twilight/.test(t)
      ? 'sunset'
      : /dawn|sunrise|morning/.test(t)
        ? 'dawn'
        : 'day';
  const snow = /snow|arctic|winter|\bice\b|frozen/.test(t);
  const river = /dry|no (water|river)/.test(t)
    ? 0
    : /ocean|lake|sea\b|coast|fjord|bay/.test(t)
      ? 55
      : water
        ? /wide|broad/.test(t)
          ? 34
          : /narrow|stream/.test(t)
            ? 9
            : 18
        : 0;
  const density = /sparse|few|scattered/.test(t) ? 0.4 : /dense|thick|packed|lush/.test(t) ? 1.6 : 1;
  const trees = /treeless|no trees/.test(t)
    ? 0
    : density * (forest ? 1 : desert ? 0 : city ? 0.035 : farm ? 0.08 : 0.6);
  const height = /\blow\b|skim|close to/.test(t) ? 8 : /high|above|aerial/.test(t) ? 45 : city ? 23 : 15;
  const fog = /fog|mist|haze|rain|storm/.test(t);
  const labels = [
    /hill/.test(t) && 'Hills',
    city && 'City',
    farm && 'Farmland',
    desert && 'Desert',
    mountains && 'Peaks',
    forest && trees && 'Forest',
    river && (river > 40 ? 'Lake' : 'River'),
    snow && 'Snow',
    fog && 'Mist',
    time,
  ];
  return {
    text,
    seed,
    city,
    farm,
    desert,
    mountains,
    forest,
    trees,
    river,
    snow,
    time,
    fog,
    height,
    density,
    fallback,
    autumn: /autumn|fall|orange trees/.test(t),
    winter: snow && (!mountains || /winter|arctic|frozen/.test(t)),
    tall: /tall|tower|skyscraper/.test(t),
    bend: /straight/.test(t) ? 0 : /wind|twist|bend/.test(t) ? 1.3 : 0.85,
    speed: /fast|rush|rapid/.test(t) ? 1.68 : /slow|gentle|drift/.test(t) ? 0.55 : 1,
    label: (fallback ? 'Unrecognized terrain · Hills · ' : '') + labels.filter(Boolean).join(' · '),
  };
}

export function randomStream(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}
const mix = (a, b, f) => a + (b - a) * f;
const smooth = (x) => x * x * (3 - 2 * x);
export function landscape(p) {
  const random = randomStream(p.seed);
  const field = Float32Array.from({ length: 256 * 256 }, () => random());
  function noise(x, y) {
    const i = Math.floor(x),
      j = Math.floor(y);
    const a = (j & 255) << 8,
      b = ((j + 1) & 255) << 8;
    const c = i & 255,
      d = (i + 1) & 255;
    const u = smooth(x - i);
    return mix(mix(field[a + c], field[a + d], u), mix(field[b + c], field[b + d], u), smooth(y - j));
  }
  const phase = random() * 6.28;
  const path = (s) => p.bend * (Math.sin(s * 0.009 + phase) * 23 + Math.sin(s * 0.023 + phase * 2) * 5);
  const width = (s) => p.river * (1 + 0.36 * (noise(s / 55, 2) - 0.5));
  function ground(x, s) {
    const edge = Math.abs(x - path(s)) - width(s);
    if (!p.river && p.city && edge < 7) return 1.15 * Math.max(0, (edge - 5.85) / 1.15);
    if (edge < 0) return Math.max(-3, edge * 0.5);
    const t = Math.max(0, edge - (p.city || p.farm ? 132 : 16));
    const n = noise(x * 0.013, s * 0.013);
    const a = noise(x * 0.037, s * 0.037);
    const rolling = (2.3 + 6 * n + 1.1 * a) * Math.min(1, Math.max(0, (edge - (p.river ? 0 : 2)) / 25));
    const base = p.city ? Math.min(1.15, edge * 0.3) : p.farm ? rolling * 0.42 : rolling;
    const ridges = 1 - Math.abs(2 * noise(x / 121, s / 118) - 1);
    const h =
      ridges * 0.48 + 0.29 * n + 0.14 * a + 0.065 * noise(x / 10, s / 10) + 0.025 * noise(x / 4, s / 4);
    return base + Math.min(t, 240) * (p.mountains ? 1.22 : p.desert ? 0.51 : 0.29) * h * h;
  }
  return { noise, path, width, ground };
}
