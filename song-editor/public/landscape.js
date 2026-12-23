// Prompt interpretation is independent of rendering. Seed controls all spatial detail.
export const initialWorld = 'A winding river through pine forests and snowy mountains at sunset';
// One-click worlds. Each is an ordinary description that can also be typed.
export const presets = [
  ['River', initialWorld],
  ['City', 'A dense city of tall towers at night'],
  ['Canyon', 'Fast flight through a winding mountain canyon with a narrow river at sunset'],
  ['Farm', 'Farm fields and red barns below the mountains at dawn'],
  ['Cloud Palace', 'Magical flight through glowing clouds, giant rainbows, and a floating unicorn crystal castle in the sky'],
  ['Prism Highway', 'Fast cosmic prism highway twisting through outer space stars, neon arches, and ringed planets'],
  ['Beach Flyover', 'Fast low military jet flyover along a sunlit tropical golden beach coastline with turquoise ocean, palm trees, and naval carrier'],
  ['Cyberpunk', 'Neon cyberpunk synthwave megacity highway at midnight with glowing magenta and cyan skyscrapers and light arches'],
  ['Volcano', 'Dramatic flight through a fiery obsidian volcano caldera canyon over a glowing molten lava river at twilight'],
  ['Aurora Lagoon', 'Bioluminescent midnight ocean lagoon under glowing emerald and violet northern lights aurora with crystal spires'],
];
export function describe(text) {
  const t = text.toLowerCase().trim();
  let seed = 2166136261;
  for (const c of t) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const prismHighway = /\b(prism highway|prism road|star highway|star road|space highway|cosmic track|cosmic highway)\b/.test(t);
  const beachFlyover = !prismHighway && /\b(beach|coastline|shoreline|flyover|tropical|palm|surf|boardwalk|carrier)\b/.test(t);
  const volcano = !prismHighway && !beachFlyover && /\b(volcan(o|ic)|lava|magma|caldera|obsidian|inferno)\b/.test(t);
  const auroraLagoon =
    !prismHighway && !beachFlyover && !volcano && /\b(aurora|northern lights|bioluminescent|lagoon|crystal spires?)\b/.test(t);
  const cyberGrid =
    !prismHighway && !beachFlyover && !volcano && !auroraLagoon && /\b(cyberpunk|synthwave|vaporwave|neon highway|grid city)\b/.test(t);
  const city =
    !prismHighway &&
    !beachFlyover &&
    !volcano &&
    !auroraLagoon &&
    (cyberGrid ||
      /\b(cit(y|ies)|urban|skyline|metropolis|skyscrapers?|downtown|town|tokyo|manhattan|buildings?)\b/.test(t));
  const farm = !prismHighway && !beachFlyover && !volcano && !auroraLagoon && !city && /farm|barn|fields?|crops?|wheat|pasture|rural|countryside|meadow/.test(t);
  // Red rock by default. Green, snowy or granite canyons use gray stone.
  const canyon = !prismHighway && !beachFlyover && !auroraLagoon && !city && !farm && (volcano || /canyon|gorge|ravine|chasm/.test(t));
  const cloudPalace =
    !prismHighway &&
    !beachFlyover &&
    !volcano &&
    !auroraLagoon &&
    !city &&
    !farm &&
    !canyon &&
    /\b(clouds?|rainbows?|castles?|palaces?|magical|unicorn|fairy|sky kingdom|dreamland|heaven)\b/.test(t);
  const special = prismHighway || beachFlyover || volcano || auroraLagoon || cyberGrid;
  const gray = /forest|pine|wood|tree|jungle|snow|winter|frozen|alpine|granite|gr[ae]y/.test(t);
  const desert = !cloudPalace && !special && (/desert|dunes?|sand|arid|mars/.test(t) || (/canyon|ravine/.test(t) && !(canyon && gray)));
  const mountains = !cloudPalace && !prismHighway && !beachFlyover && !auroraLagoon && (canyon || /mountain|alpine|alps|peak|rocky|\bridge|cliff|canyon|valley/.test(t));
  const forest = !cloudPalace && !special && /forest|pine|wood|tree|jungle|rainforest/.test(t);
  const water = !cloudPalace && !prismHighway && !volcano && (beachFlyover || auroraLagoon || /river|water|ocean|lake|canal|sea\b|coast|fjord|bay/.test(t));
  const fallback = !(special || city || farm || desert || forest || water || mountains || cloudPalace || /hill/.test(t));
  const time = prismHighway
    ? 'space'
    : cyberGrid
      ? 'cyber'
      : volcano
        ? 'volcano'
        : auroraLagoon
          ? 'aurora'
          : beachFlyover
            ? 'day'
            : /night|moon|stars?|neon|midnight|dark/.test(t)
              ? 'night'
              : /sunset|dusk|golden|evening|twilight/.test(t)
                ? 'sunset'
                : /dawn|sunrise|morning/.test(t)
                  ? 'dawn'
                  : cloudPalace
                    ? 'magic'
                    : 'day';
  const snow = !cloudPalace && !special && /snow|arctic|winter|\bice\b|frozen/.test(t);
  const channel =
    cloudPalace || prismHighway || volcano || cyberGrid || /dry|no (water|river)/.test(t)
      ? 0
      : beachFlyover || auroraLagoon || /ocean|lake|sea\b|coast|fjord|bay/.test(t)
        ? 55
        : water
          ? /wide|broad/.test(t)
            ? 34
            : /narrow|stream/.test(t)
              ? 9
              : 18
          : 0;
  // Leave room for the walls beside even a wide river.
  const river = canyon ? Math.min(channel, channel > 18 ? 20 : 11) : channel;
  const density = /sparse|few|scattered/.test(t) ? 0.4 : /dense|thick|packed|lush/.test(t) ? 1.6 : 1;
  const trees =
    cloudPalace || special || /treeless|no trees/.test(t)
      ? 0
      : density * (forest ? 1 : desert ? 0 : city ? 0.035 : farm ? 0.08 : 0.6);
  const height = beachFlyover
    ? 11
    : prismHighway
      ? 14
      : /\blow\b|skim|close to/.test(t)
        ? 8
        : /high|above|aerial/.test(t)
          ? 45
          : city
            ? 23
            : cloudPalace
              ? 20
              : 15;
  const fog = /fog|mist|haze|rain|storm/.test(t);
  const labels = [
    prismHighway && 'Prism Highway',
    beachFlyover && 'Beach Flyover',
    cyberGrid && 'Cyberpunk',
    volcano && 'Volcano Core',
    auroraLagoon && 'Aurora Lagoon',
    cloudPalace && 'Cloud Palace',
    /hill/.test(t) && 'Hills',
    city && !cyberGrid && 'City',
    farm && 'Farmland',
    canyon && !volcano && 'Canyon',
    desert && !canyon && 'Desert',
    mountains && !canyon && 'Peaks',
    forest && trees && 'Forest',
    river && !beachFlyover && !auroraLagoon && (channel > 40 && !canyon ? 'Lake' : 'River'),
    snow && 'Snow',
    fog && 'Mist',
    time,
  ];
  return {
    text,
    seed,
    prismHighway,
    beachFlyover,
    cyberGrid,
    volcano,
    auroraLagoon,
    night: ['night', 'space', 'cyber', 'volcano', 'aurora'].includes(time),
    city,
    farm,
    desert,
    canyon,
    cloudPalace,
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
    tall: cyberGrid || /tall|tower|skyscraper/.test(t),
    bend: (/straight/.test(t) ? 0 : prismHighway ? 1.25 : beachFlyover ? 0.48 : /wind|twist|bend/.test(t) ? 1.3 : 0.85) * (canyon ? 1.35 : 1),
    speed: beachFlyover ? 1.55 : prismHighway ? 1.48 : /fast|rush|rapid/.test(t) ? 1.68 : /slow|gentle|drift/.test(t) ? 0.55 : 1,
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
  // Distance from the route to the foot of the wall on one side. Always clear of the camera.
  const foot = (s, side) => {
    const k = side < 0 ? 31 : 87;
    return Math.max(width(s), 8) + 6 + 8 * noise(s / 43, k) + 5 * noise(s / 13, k + 9) + 1.8 * noise(s / 4, k + 5);
  };
  // Cliffs separated by ledges, as [distance beyond the foot, fraction of the wall height].
  const tiers = [
    [0, 0],
    [4, 0.4],
    [10, 0.45],
    [14, 0.73],
    [21, 0.78],
    [25, 1],
  ];
  function wall(d) {
    for (let i = 1; i < tiers.length; i++) {
      const [d0, h0] = tiers[i - 1],
        [d1, h1] = tiers[i];
      if (d < d1) return mix(h0, h1, (d - d0) / (d1 - d0));
    }
    return 1;
  }
  // Mesh columns follow the foot of each wall. A fixed grid would cut the cliffs into sawteeth.
  function column(offset, s) {
    const side = offset < 0 ? -1 : 1,
      a = Math.abs(offset),
      f = foot(s, side);
    return side * (a < 20 ? (a / 20) * f : f + a - 20);
  }
  function gorge(x, s) {
    const dx = x - path(s),
      side = dx < 0 ? -1 : 1,
      k = side < 0 ? 31 : 87;
    const edge = Math.abs(dx) - width(s),
      f = foot(s, side),
      d = Math.abs(dx) - f;
    if (edge < 0) return Math.max(-3, edge * 0.5);
    const slope = Math.min(1, edge / (f - width(s)));
    const floor = Math.min(1.1, edge * 0.4) + 3 * slope * slope + 0.7 * noise(x * 0.16, s * 0.16) * slope;
    if (d <= 0) return floor;
    const h = 62 + 44 * noise(s / 97, k + 20);
    // Upper cliffs step back by a varying amount, so the ledges widen and pinch out.
    const back = d < 4 ? 0 : Math.min(d - 4, 5 * noise(s / 19, k + 40));
    const rough = (noise(x * 0.21, s * 0.21) - 0.5) * Math.min(5, d);
    const rim = Math.max(0, d - 30);
    return floor + h * wall(d - back) + rough + Math.min(rim, 200) * 0.3 * noise(x / 90, s / 90);
  }
  function ground(x, s) {
    if (p.prismHighway) return -30;
    if (p.cloudPalace) {
      return -2 + 5.2 * noise(x * 0.022, s * 0.022) + 2.4 * noise(x * 0.07, s * 0.07);
    }
    if (p.beachFlyover) {
      // Asymmetric coastline: sparkling open ocean on the left, golden sand beach & coastal hills on the right
      const dx = x - path(s);
      const shore = 8 + 7 * (noise(s / 62, 5) - 0.5);
      if (dx < shore) return -2.2;
      const inland = dx - shore;
      if (inland < 34) return 0.12 + inland * 0.065 + 0.35 * noise(x * 0.08, s * 0.08);
      const hill = inland - 34;
      const n = noise(x * 0.015, s * 0.015);
      return 2.35 + Math.min(hill, 220) * (0.14 + 0.32 * n * n);
    }
    if (p.auroraLagoon) {
      const dx = Math.abs(x - path(s)) - 42;
      if (dx < 0) return -2.5;
      return 0.4 + Math.min(dx, 180) * 0.16 * (0.4 + noise(x * 0.025, s * 0.025));
    }
    if (p.canyon) return gorge(x, s);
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
  return { noise, path, width, ground, foot, column };
}
