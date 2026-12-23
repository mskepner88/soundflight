// Pure aerobatic stunt choreography, squadron maneuvers, and signature power math for Soundflight flyers.

export const flyerStunts = [
  { id: 'roll', label: 'Barrel Roll', short: 'Roll', key: '1', duration: 1.35, group: 'aero', stagger: 0.14 },
  { id: 'loop', label: 'Loop-the-Loop', short: 'Loop', key: '2', duration: 1.9, group: 'aero', stagger: 0.1 },
  { id: 'corkscrew', label: 'Corkscrew', short: 'Spiral', key: '3', duration: 2.0, group: 'aero', stagger: 0.12 },
  { id: 'dash', label: 'Mach Dash', short: 'Dash', key: '4', duration: 1.5, group: 'aero', stagger: 0.08 },
  { id: 'skim', label: 'Dive Skim', short: 'Skim', key: '5', duration: 1.9, group: 'aero', stagger: 0.09 },
  { id: 'invert', label: 'Inverted Glide', short: 'Invert', key: '6', duration: 2.5, group: 'aero', stagger: 0.12 },
  { id: 'backflip', label: 'Backflip Spin', short: 'Flip', key: '7', duration: 1.6, group: 'aero', stagger: 0.12 },
  { id: 'burst', label: 'Bomb Burst', short: 'Burst', key: '8', duration: 2.35, group: 'squad', stagger: 0.0 },
  { id: 'helix', label: 'Squadron Helix', short: 'Helix', key: '9', duration: 2.45, group: 'squad', stagger: 0.0 },
  { id: 'power', label: 'Signature Power', short: 'Power', key: '0', duration: 2.0, group: 'power', stagger: 0.05 },
];

export const stuntById = Object.fromEntries(flyerStunts.map((s) => [s.id, s]));
export const stuntByKey = Object.fromEntries(flyerStunts.map((s) => [s.key, s]));
export const flyerStuntKeys = ['', ...flyerStunts.map((s) => s.id)];
export const stuntPresets = [['', 'Auto stunts'], ...flyerStunts.map((s) => [s.id, s.label])];

export function signaturePowerForKind(kind = 'hero') {
  if (kind === 'solar') return 'solar_beam';
  if (kind === 'thunder') return 'thunder_strike';
  if (kind === 'psychic') return 'psychic_nova';
  if (kind === 'dragon' || kind === 'bird') return 'flame_burst';
  if (kind === 'unicorn') return 'prism_wave';
  return 'hyper_pulse';
}

function smoothstep(x) {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

function bell(x) {
  const c = Math.max(0, Math.min(1, x));
  return Math.sin(c * Math.PI);
}

/**
 * Evaluate per-member stunt offset & Euler rotation bonus for normalized stunt clock `t` (seconds since start).
 * Returns `{ active, dx, dy, dz, rx, ry, rz, boost, fxProgress }` — guaranteed smooth C1 entry/exit (zero jitter).
 */
export function evalStunt(stuntId, t, { dir = 1, index = 0, count = 1 } = {}) {
  const def = stuntById[stuntId];
  if (!def || t < 0) {
    return { active: false, dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, boost: 0, fxProgress: -1 };
  }
  const staggerCap = count > 1 ? Math.min(0.65, (count - 1) * def.stagger) : 0;
  const delay = count > 1 && def.stagger > 0 ? (index / Math.max(1, count - 1)) * staggerCap : 0;
  const localT = t - delay;
  const dur = def.duration;
  if (localT < 0 || localT >= dur) {
    return { active: t < dur + staggerCap, dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, boost: 0, fxProgress: -1 };
  }

  const u = localT / dur;
  const ease = smoothstep(u);
  const env = bell(u);
  const side = index % 2 === 0 ? 1 : -1;
  let dx = 0,
    dy = 0,
    dz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    boost = env * 0.45,
    fxProgress = -1;

  switch (stuntId) {
    case 'roll': {
      rz = dir * ease * Math.PI * 2;
      dy = env * 1.5;
      dx = dir * Math.sin(u * Math.PI * 2) * 0.65;
      break;
    }
    case 'loop': {
      // Full vertical 360-degree overhead loop-the-loop
      const theta = ease * Math.PI * 2;
      const R = 4.6;
      dy = R * (1 - Math.cos(theta)) * 0.72;
      dz = -R * Math.sin(theta) * 0.65;
      rx = theta; // pitches nose up, over the top inverted, dives back cleanly to 0!
      boost = 0.35 + env * 0.65;
      fxProgress = u > 0.38 && u < 0.72 ? (u - 0.38) / 0.34 : -1;
      break;
    }
    case 'corkscrew': {
      // Helical barrel climb spinning 720 degrees around a forward corkscrew axis
      const turns = ease * Math.PI * 4;
      const r = 2.6 * env;
      dx = Math.sin(turns) * r * dir;
      dy = (1 - Math.cos(turns)) * r * 0.55 + env * 1.4;
      rz = dir * turns;
      rx = Math.sin(u * Math.PI) * 0.22;
      boost = 0.4 + env * 0.6;
      break;
    }
    case 'dash': {
      // Brief pullback anticipation, then supersonic rocket surge through a Mach cone
      if (u < 0.22) {
        const k = smoothstep(u / 0.22);
        dz = k * 3.2;
        dy = -k * 0.45;
        rx = -k * 0.14;
      } else if (u < 0.62) {
        const k = smoothstep((u - 0.22) / 0.4);
        dz = 3.2 - k * 16.2; // shoots far forward (-13)
        dy = -0.45 + Math.sin(k * Math.PI) * 1.1;
        rx = 0.2 * Math.sin(k * Math.PI);
        rz = dir * Math.sin(k * Math.PI) * 0.35;
        boost = 1.0;
        fxProgress = (u - 0.22) / 0.4;
      } else {
        const k = smoothstep((u - 0.62) / 0.38);
        dz = -13.0 * (1 - k);
        dy = 0.5 * (1 - k);
        boost = (1 - k) * 0.6;
      }
      break;
    }
    case 'skim': {
      // Dramatic nose-dive skim near the river/road surface, then crisp pull-up soar!
      const dive = Math.sin(u * Math.PI);
      const wave = Math.sin(u * Math.PI * 2);
      dy = -4.8 * dive + Math.max(0, -wave) * 2.2;
      dz = -4.2 * dive;
      rx = -wave * 0.52;
      rz = dir * wave * 0.24;
      boost = 0.35 + dive * 0.65;
      fxProgress = u > 0.28 && u < 0.72 ? (u - 0.28) / 0.44 : -1;
      break;
    }
    case 'invert': {
      // Crisp 180 roll onto back -> smooth inverted glide -> 180 roll back upright
      if (u < 0.24) {
        rz = dir * smoothstep(u / 0.24) * Math.PI;
      } else if (u < 0.76) {
        const mid = (u - 0.24) / 0.52;
        rz = dir * Math.PI + Math.sin(mid * Math.PI * 2) * 0.08;
        dy = 1.3 + Math.sin(mid * Math.PI) * 0.9;
        rx = -0.14 * Math.sin(mid * Math.PI);
      } else {
        const out = smoothstep((u - 0.76) / 0.24);
        rz = dir * (Math.PI + out * Math.PI);
        dy = 1.3 * (1 - out);
      }
      break;
    }
    case 'backflip': {
      // Celebratory 360 backflip + 360 flat victory twirl!
      rx = ease * Math.PI * 2;
      ry = dir * ease * Math.PI * 2;
      dy = env * 3.4;
      dz = -Math.sin(u * Math.PI) * 1.4;
      boost = 0.45 + env * 0.55;
      break;
    }
    case 'burst': {
      // Blue Angels Bomb Burst! Full 360 starburst radial spread & dramatic snap back
      const spread = Math.pow(env, 0.78);
      if (count <= 1) {
        dy = spread * 4.5;
        rz = dir * ease * Math.PI * 2;
        dz = -spread * 4.5;
      } else {
        const angle = (index / count) * Math.PI * 2 + Math.PI / 4;
        const radius = 8.5 + Math.min(6, count * 0.65);
        dx = Math.cos(angle) * radius * spread;
        dy = Math.sin(angle) * radius * 0.58 * spread + spread * 1.6;
        dz = -Math.abs(Math.cos(angle)) * 4.5 * spread;
        rz = -Math.cos(angle) * 0.95 * spread + dir * ease * Math.PI * 2;
        rx = Math.sin(angle) * 0.45 * spread;
      }
      boost = 0.5 + spread * 0.5;
      fxProgress = u;
      break;
    }
    case 'helix': {
      // Wingman double-helix orbit + leapfrog lead swap (solo flyer: high-speed figure-8 slalom!)
      const twist = ease * Math.PI * 4;
      if (count <= 1) {
        dx = Math.sin(twist) * 6.2 * env * dir;
        dy = Math.sin(twist * 0.5) * 2.4 * env;
        rz = -Math.cos(twist) * 0.75 * env * dir;
        dz = -env * 3.2;
      } else {
        const phase = (index / count) * Math.PI * 2;
        const rad = index === 0 ? 1.8 : 4.2 + (index % 3) * 1.5;
        dx = Math.cos(twist + phase) * rad * env;
        dy = Math.sin(twist + phase) * rad * 0.65 * env + (index > 0 ? env * 1.2 : 0);
        // Leapfrog forward surge for back-row members!
        dz = (index > 0 ? -Math.sin(u * Math.PI) * (5.5 + index * 1.2) : Math.sin(u * Math.PI) * 2.5);
        rz = -Math.sin(twist + phase) * 0.75 * env;
        rx = Math.cos(twist + phase) * 0.22 * env;
      }
      boost = 0.35 + env * 0.65;
      break;
    }
    case 'power': {
      // Heroic signature power charge -> unleash -> smooth return!
      if (u < 0.25) {
        const k = smoothstep(u / 0.25);
        dy = k * 2.2;
        dz = k * 1.8;
        rx = k * 0.22;
      } else {
        const fireU = (u - 0.25) / 0.75;
        const fEnv = bell(fireU);
        dy = 2.2 * (1 - fireU * 0.5) + fEnv * 0.8;
        dz = 1.8 * (1 - fireU) - fEnv * 3.8;
        rx = 0.22 * (1 - fireU) - fEnv * 0.14;
        rz = side * Math.sin(fireU * Math.PI * 2) * 0.18;
        boost = 0.6 + fEnv * 0.4;
        fxProgress = fireU;
      }
      break;
    }
  }

  return { active: true, dx, dy, dz, rx, ry, rz, boost, fxProgress };
}

/**
 * Choose an expressive stunt automatically from live stem energies so songs showcase varied choreography
 * without repeating the same stunt back-to-back.
 */
export function pickAutoStunt({ role = 'rms', count = 1, lastStunt = '', serial = 0 } = {}) {
  let pool;
  if (role === 'vocals' || role === 'lead') {
    pool = ['power', 'loop', 'backflip', 'invert'];
  } else if (role === 'bass') {
    pool = count >= 2 ? ['burst', 'helix', 'skim', 'power'] : ['skim', 'burst', 'loop', 'power'];
  } else if (role === 'drums') {
    pool = ['dash', 'roll', 'corkscrew', 'backflip'];
  } else {
    pool = count >= 2
      ? ['loop', 'burst', 'power', 'dash', 'helix', 'corkscrew', 'skim', 'invert', 'backflip', 'roll']
      : ['loop', 'power', 'dash', 'corkscrew', 'skim', 'invert', 'backflip', 'roll'];
  }
  const filtered = pool.filter((id) => id !== lastStunt);
  const list = filtered.length ? filtered : pool;
  return list[Math.abs(serial) % list.length];
}
