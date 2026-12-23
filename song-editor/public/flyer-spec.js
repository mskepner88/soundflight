// Pure prompt parser and preset catalog for Soundflight flying characters.
export const flyerPresets = [
  ['None', ''],
  ['Man', 'Man with full dark dreadlocks, beard, navy jacket, and glowing purple cape'],
  ['Woman', 'Woman with fair skin, long golden blonde hair, emerald hero suit, and flowing rose gold cape'],
  ['Girl', 'Girl with medium brown hair flying in a purple adventure cape'],
  ['Boy', 'Small boy with longer blonde hair flying in a blue star suit and red cape'],
  ['Unicorn', 'White winged unicorn with rainbow mane and stardust trail'],
  ['Solar Warrior', 'Solar Warrior with blazing golden spiky hair, amber and cobalt martial tunic, and radiant solar aura'],
  ['Astral Esper', 'Astral Esper floating sleek lavender psychic sentinel with violet tail and glowing plasma orb'],
  ['Thunder Knight', 'Thunder Knight with winged silver helm, crimson cloak, glowing runic storm hammer, and electric cyan lightning'],
  ['Caped Hero', 'Caped superhero in royal blue suit with flowing crimson cape and gold emblem'],
  ['Flying Cat', 'Orange tabby flying cat with flowing crimson cape and stardust trail'],
  ['Flying Dog', 'Golden flying dog with flowing crimson cape and stardust trail'],
  ['Dragon', 'Crimson fire dragon with sweeping wings and ember trail'],
  ['Phoenix', 'Golden flame phoenix with radiant fire wings'],
  ['Starfighter', 'Sleek silver starfighter with glowing cyan thrusters'],
  ['Sky Whale', 'Luminous indigo celestial sky whale with glowing cyan fins'],
  ['Butterfly', 'Iridescent magenta and gold giant butterfly'],
  ['UFO', 'Chrome flying saucer with neon cyan beam'],
];

export const flyerFormations = [
  ['v', 'V-Formation'],
  ['circle', 'Sky Ring (Circle)'],
  ['line', 'Line Abreast'],
  ['echelon', 'Diagonal Echelon'],
  ['swarm', 'Playful Swarm'],
  ['weave', 'Weaving V'],
  ['left', 'Left Wing'],
  ['right', 'Right Wing'],
];

export const flyerTrails = [
  ['auto', 'Auto (by flyer)'],
  ['stardust', 'Stardust'],
  ['rainbow', 'Rainbow'],
  ['fire', 'Fire embers'],
  ['neon', 'Neon ribbon'],
  ['none', 'No trail'],
];

const colorWords = [
  [/\b(crimson|scarlet|ruby|red)\b/i, '#e63946'],
  [/\b(royal blue|cobalt|sapphire|blue)\b/i, '#2563eb'],
  [/\b(cyan|aqua|teal|turquoise|ice|frost|glacier)\b/i, '#38e8ff'],
  [/\b(emerald|jade|lime|forest|green)\b/i, '#22c55e'],
  [/\b(gold|golden|yellow|amber|solar|sun)\b/i, '#fbbf24'],
  [/\b(orange|flame|lava|tangerine|ember)\b/i, '#ff7a29'],
  [/\b(purple|violet|amethyst|plum)\b/i, '#a855f7'],
  [/\b(indigo|midnight|cosmic|galaxy)\b/i, '#4f46e5'],
  [/\b(pink|magenta|rose|fuchsia|coral)\b/i, '#f472b6'],
  [/\b(white|pearl|snow|ivory|angelic|cloud)\b/i, '#f4f7ff'],
  [/\b(black|obsidian|shadow|dark|stealth|onyx)\b/i, '#1f2636'],
  [/\b(silver|chrome|steel|metallic|platinum)\b/i, '#cbd5e1'],
];

function extractColors(text) {
  const hits = [];
  for (const [re, hex] of colorWords) {
    const m = text.match(re);
    if (m) hits.push({ idx: m.index, hex });
  }
  hits.sort((a, b) => a.idx - b.idx);
  return hits.map((h) => h.hex);
}

function colorBefore(text, targetRe) {
  const m = text.match(targetRe);
  if (!m) return null;
  const before = text.slice(Math.max(0, m.index - 28), m.index);
  const cols = extractColors(before);
  return cols.at(-1) || null;
}

export function describeFlyer(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return null;
  const s = text.toLowerCase();

  let kind = 'hero';
  if (/\b(solar ?warrior|solar ?hero|aura ?fighter|martial ?tunic|spiky ?hair|golden ?aura)\b/.test(s)) kind = 'solar';
  else if (/\b(astral ?esper|psychic|telekinetic|esper|plasma ?orb)\b/.test(s)) kind = 'psychic';
  else if (/\b(thunder ?knight|storm ?knight|storm ?hammer|thunder ?hero|winged ?helm)\b/.test(s)) kind = 'thunder';
  else if (/\b(kid|child|girl|boy|toddler|princess|prince|explorer)\b/.test(s)) kind = 'kid';
  else if (/\b(cat|kitty|kitten|feline|tabby|panther|cheetah|leopard|lion|tiger|lynx)\b/.test(s)) kind = 'cat';
  else if (/\b(dog|puppy|pup|doggy|canine|hound|corgi|husky|retriever|beagle|labrador|poodle|bulldog|wolf|fox|shiba)\b/.test(s))
    kind = 'dog';
  else if (/\b(unicorn|pegasus|alicorn|horse|pony|stallion|reindeer|deer|pegacorn)\b/.test(s)) kind = 'unicorn';
  else if (/\b(dragon|wyvern|wyrm|gargoyle|pterodactyl|dinosaur|bat|hydra|serpent)\b/.test(s)) kind = 'dragon';
  else if (/\b(phoenix|bird|eagle|hawk|falcon|owl|raven|crow|swan|dove|parrot|flamingo|seagull|griffin|gryphon)\b/.test(s))
    kind = 'bird';
  else if (/\b(starfighter|fighter|jet|plane|airplane|spaceship|ship|rocket|shuttle|car|motorcycle|bike|drone|glider|missile)\b/.test(s))
    kind = 'craft';
  else if (/\b(whale|dolphin|shark|manta|ray|fish|orca|leviathan|turtle|jellyfish)\b/.test(s)) kind = 'whale';
  else if (/\b(butterfly|moth|dragonfly|bee|wasp|firefly)\b/.test(s)) kind = 'butterfly';
  else if (/\b(ufo|saucer|alien|comet|meteor|planet|orb)\b/.test(s)) kind = 'ufo';
  else if (
    /\b(dreadlocks?|dreads?|locs?|hero|superhero|vigilante|armored|guardian|caped|cape|angel|fairy|wizard|witch|astronaut|spaceman|surfer|hoverboard|knight|samurai|ninja|robot|mech|cyborg|runner|person|human|man|woman|builder|creator)\b/.test(
      s,
    )
  )
    kind = 'hero';
  else kind = 'bird';

  const rainbow = /\b(rainbow|prism|iridescent|pastel|unicorn)\b/.test(s);
  const fire = /\b(fire|flame|phoenix|lava|ember|burning|solar|inferno)\b/.test(s);
  const neon = /\b(neon|cyber|laser|electric|glow|glowing|luminous|hologram|plasma|celestial)\b/.test(s);
  const ice = /\b(ice|frost|frozen|snow|glacier|crystal)\b/.test(s);

  const defaults = {
    solar: { primary: '#f59e0b', secondary: '#1e40af', accent: '#fde047', trail: 'fire' },
    psychic: { primary: '#e4dff2', secondary: '#7e3af2', accent: '#e879f9', trail: 'neon' },
    thunder: { primary: '#334155', secondary: '#c81e2b', accent: '#38e8ff', trail: 'neon' },
    kid: { primary: '#a855f7', secondary: '#f472b6', accent: '#fde047', trail: 'stardust' },
    unicorn: { primary: '#f4f7ff', secondary: '#fbbf24', accent: '#f472b6', trail: 'rainbow' },
    hero: { primary: '#2563eb', secondary: '#dc2626', accent: '#fbbf24', trail: 'stardust' },
    cat: { primary: '#f59e0b', secondary: '#dc2626', accent: '#fde68a', trail: 'stardust' },
    dog: { primary: '#eab308', secondary: '#dc2626', accent: '#fef08a', trail: 'stardust' },
    dragon: { primary: '#b91c1c', secondary: '#ff7a29', accent: '#fbbf24', trail: 'fire' },
    bird: { primary: '#f97316', secondary: '#fbbf24', accent: '#fef08a', trail: 'fire' },
    craft: { primary: '#cbd5e1', secondary: '#334155', accent: '#38e8ff', trail: 'neon' },
    whale: { primary: '#312e81', secondary: '#4f46e5', accent: '#38e8ff', trail: 'stardust' },
    butterfly: { primary: '#ec4899', secondary: '#fbbf24', accent: '#a855f7', trail: 'stardust' },
    ufo: { primary: '#cbd5e1', secondary: '#1e293b', accent: '#38e8ff', trail: 'neon' },
  }[kind];

  const cols = extractColors(s);
  const preserveCanonical = ['solar', 'psychic', 'thunder'].includes(kind);
  let primary = (!preserveCanonical && cols[0]) || defaults.primary;
  let secondary = (!preserveCanonical && cols[1]) || defaults.secondary;
  let accent = (!preserveCanonical && cols[2]) || defaults.accent;

  // Named heroic/fantasy templates when explicit colors are omitted
  if (kind === 'hero') {
    if (/\b(dreadlocks?|dreads?|locs?|builder|creator)\b/.test(s) && !cols.length) {
      primary = '#1e3a5f';
      secondary = '#8b5cf6';
      accent = '#fbbf24';
    } else if (/\bwoman\b/.test(s) && !cols.length) {
      primary = '#14b8a6';
      secondary = '#f472b6';
      accent = '#fde047';
    } else if (/\b(shadow ?knight|vigilante|night ?knight)\b/.test(s) && !cols.length) {
      primary = '#1e2433';
      secondary = '#111622';
      accent = '#fbbf24';
    } else if (/\b(armored ?hero|exo ?suit)\b/.test(s) && !cols.length) {
      primary = '#c81e1e';
      secondary = '#fbbf24';
      accent = '#38e8ff';
    } else if (/\bangel\b/.test(s) && !cols.length) {
      primary = '#f4f7ff';
      secondary = '#fef3c7';
      accent = '#fbbf24';
    } else if (/\b(witch|wizard)\b/.test(s) && !cols.length) {
      primary = '#3b1d5a';
      secondary = '#1e1b2e';
      accent = '#a855f7';
    } else if (/\b(astronaut|spaceman)\b/.test(s) && !cols.length) {
      primary = '#f1f5f9';
      secondary = '#334155';
      accent = '#fbbf24';
    } else if (/\bfairy\b/.test(s) && !cols.length) {
      primary = '#f472b6';
      secondary = '#a7f3d0';
      accent = '#fde047';
    }
  }
  let hairColor = '#6b4226';
  let hairLength = 'medium';
  let isToddler = false;
  if (kind === 'kid') {
    if (/\bboy\b/.test(s) && !cols.length) {
      primary = '#38bdf8';
      secondary = '#e63946';
      accent = '#fbbf24';
    }
    if (/\b(blonde|blond|golden hair|yellow hair)\b/.test(s)) hairColor = '#f4d36a';
    else if (/\b(brown hair|brunette|chestnut)\b/.test(s)) hairColor = '#6b4226';
    else if (/\b(black hair|dark hair)\b/.test(s)) hairColor = '#1b1d26';
    else if (/\b(red hair|ginger)\b/.test(s)) hairColor = '#c2410c';
    if (/\b(long|longer)\b/.test(s)) hairLength = 'long';
    else if (/\bshort\b/.test(s)) hairLength = 'short';
    if (/\b(3 year|three year|toddler|little boy|small 3|small boy|little girl)\b/.test(s)) isToddler = true;
  } else if (kind === 'hero') {
    if (/\b(blonde|blond|golden blonde|yellow hair)\b/.test(s)) hairColor = '#f5d778';
    else if (/\b(brown hair|brunette|chestnut)\b/.test(s)) hairColor = '#6b4226';
    else if (/\b(red hair|ginger)\b/.test(s)) hairColor = '#c2410c';
    else hairColor = '#151720';
    if (/\b(long|longer|flowing hair)\b/.test(s)) hairLength = 'long';
  }
  if (kind === 'cat' && !cols.length) {
    if (/\b(panther|black|tuxedo)\b/.test(s)) {
      primary = '#1e2433';
      secondary = '#a855f7';
      accent = '#f4f7ff';
    } else if (/\b(prism|rainbow)\b/.test(s)) {
      primary = '#94a3b8';
      secondary = '#f472b6';
      accent = '#fde047';
    }
  }
  if (kind === 'dog' && !cols.length) {
    if (/\b(super ?dog|hero ?dog|caped)\b/.test(s)) {
      primary = '#f4f7ff';
      secondary = '#dc2626';
      accent = '#fbbf24';
    } else if (/\b(husky|wolf)\b/.test(s)) {
      primary = '#94a3b8';
      secondary = '#38e8ff';
      accent = '#f4f7ff';
    } else if (/\bfox\b/.test(s)) {
      primary = '#ea580c';
      secondary = '#f4f7ff';
      accent = '#fbbf24';
    }
  }
  if (ice && !cols.length) {
    primary = '#bae6fd';
    secondary = '#38bdf8';
    accent = '#f0f9ff';
  }

  // Targeted phrase colors override defaults ("red cape", "gold mane", "cyan thrusters")
  const capeCol = colorBefore(s, /\bcape\b/);
  if (capeCol) secondary = capeCol;
  const wingCol = colorBefore(s, /\bwings?\b/);
  if (wingCol) secondary = wingCol;
  const maneCol = colorBefore(s, /\b(mane|tail|emblem|thrusters?|beam|fins?)\b/);
  if (maneCol) accent = maneCol;

  const hasWings =
    ['dragon', 'bird', 'butterfly'].includes(kind) ||
    (kind === 'unicorn' && !/\b(wingless|no wings)\b/.test(s)) ||
    /\b(wing|winged|wings|pegasus|alicorn|angel|fairy|valkyrie)\b/.test(s);
  const hasCape =
    ((kind === 'hero' || kind === 'kid' || kind === 'cat' || kind === 'dog') &&
      !/\b(no cape|capeless|armored ?hero|exo ?suit|astronaut|spaceman|surfer|fairy|angel|robot|mech)\b/.test(s)) ||
    /\b(cape|caped)\b/.test(s);
  const hasHorn =
    /\b(unicorn|alicorn|horn|horned|narwhal|pegacorn)\b/.test(s) ||
    (kind === 'unicorn' && !/\b(horse|pony|stallion|pegasus|lion|tiger|wolf|cat|dog|fox|deer)\b/.test(s));
  const hasHalo = /\b(angel|halo|celestial)\b/.test(s) && kind === 'hero';
  const hasBroom = /\b(witch|broom)\b/.test(s);
  const hasBoard = /\b(surfer|hoverboard|skateboard|board)\b/.test(s);
  const hasJetpack = /\b(armored ?hero|exo ?suit|astronaut|spaceman|jetpack|robot|mech|rocket)\b/.test(s) && kind === 'hero';
  const hasHelmet = /\b(astronaut|spaceman|armored ?hero|exo ?suit|robot|mech|knight|cyber)\b/.test(s) && kind === 'hero';
  const hasDreads = /\b(dreadlocks?|dreads?|locs?)\b/.test(s) && kind === 'hero';
  const hasBeard = /\b(beard|bearded)\b/.test(s) && kind === 'hero';
  const hasLongHair = (/\bwoman\b/.test(s) || hairLength === 'long') && !hasDreads && kind === 'hero';
  const skinColor = /\bfair\b/.test(s) ? '#fde3d0' : hasDreads ? '#d69f7e' : '#f3c6a2';
  const isCar = /\b(car|coupe|hovercar|truck|cruiser)\b/.test(s);
  const isRocket = /\b(rocket|missile|shuttle)\b/.test(s);

  let scale = kind === 'kid' ? (isToddler ? 0.78 : 0.94) : 1;
  if (/\b(giant|huge|massive|colossal|big)\b/.test(s)) scale = 1.45;
  else if (/\b(tiny|mini)\b/.test(s)) scale = 0.65;

  let trail = defaults.trail;
  if (/\b(no trail|trail off)\b/.test(s)) trail = 'none';
  else if (/\b(rainbow|prism)\b/.test(s)) trail = 'rainbow';
  else if (fire) trail = 'fire';
  else if (neon) trail = 'neon';
  else if (/\b(stardust|sparkle|magic|fairy|star)\b/.test(s)) trail = 'stardust';

  const label = text.length > 32 ? text.slice(0, 31) + '…' : text;
  return {
    kind,
    label,
    primary,
    secondary,
    accent,
    rainbow,
    fire,
    neon,
    hasWings,
    hasCape,
    hasHorn,
    hasHalo,
    hasBroom,
    hasBoard,
    hasJetpack,
    hasHelmet,
    hasDreads,
    hasBeard,
    hasLongHair,
    skinColor,
    isCar,
    isRocket,
    hairColor,
    hairLength,
    isToddler,
    scale,
    trail,
  };
}
