import { NS, SPECIES } from '../chem/species';
import { CAP } from './config';
import type { Flask } from './flask';
import { ORIGIN, type Pose } from './space';

/**
 * Fluid weighs 1 µg per unit of its atoms' weight (see ATOM_WEIGHT), so a billion atoms of weight 1 (a full flask of
 * M) weigh 1 kg, and of R, 6 kg.
 */
export const GRAMS_PER_WEIGHT = 1000 / CAP;
/** Nominal weight of an empty flask; each one is off by up to ±GLASS_ERROR. */
export const GLASS_GRAMS = 100;
export const GLASS_ERROR = 6;
/** The heaviest load a scale can read, in grams: more than two full flasks of the heaviest molecule. */
export const SCALE_MAX = 30000;
/**
 * How many of the scale's own units a gram is: it doesn't read in grams, so that what a full flask reads isn't a round
 * number. Drawn once from an exponential distribution of mean 1, and fixed.
 */
export const SCALE_UNIT = 0.32824659;

/**
 * The empty weight of the flask in shelf slot i. Deterministic, so the same
 * flask weighs the same every game, but not round, so weighing fluid means
 * taring with the flask on first.
 */
export function glassGrams(i: number): number {
  // one round of mulberry32 seeded with the slot, mapped to [0, 1)
  let t = Math.imul(i + 1, 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const u = ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  return GLASS_GRAMS + GLASS_ERROR * (2 * u - 1);
}

/** What a flask and the fluid in it weigh, in grams. */
export function flaskGrams(f: Flask): number {
  let w = 0;
  for (let s = 0; s < NS; s++) if (f.n[s]) w += f.n[s] * SPECIES[s].weight;
  return f.glass + w * GRAMS_PER_WEIGHT;
}

/**
 * Scale geometry in local units, origin at the top center of the platform, y down as on the old flat bench. It's two
 * cells long and one deep (see CELL), a little inside them, so two flasks stand on it side by side, anywhere along it:
 * the display just wide enough for six seven-segment cells (a reading below −SCALE_MAX's five digits), and the tare key
 * beside it.
 */
export const SCALE_SHAPE = {
  platform: { x0: -58, x1: 58 },
  /** How far the platform and body reach out front and back. */
  depth: 29,
  body: { x0: -54, x1: 54, y1: 40 },
  display: { x0: -50, x1: 22, y0: 12, y1: 32 },
  tare: { x0: 27, x1: 50, y0: 14, y1: 30 },
  /** Bounding box, including flasks standing on it. */
  box: { x0: -58, x1: 58, y0: -74, y1: 42 },
};

/**
 * A bench scale, reading in whole units of its own (see SCALE_UNIT). Flasks stand anywhere on its platform, as on a counter, their bases wholly on it
 * (see platformSpot in bodies.ts).
 */
export class Scale {
  /**
   * What's standing on the platform, and where: each flask's offset from its middle, in the scale's own frame, `dx`
   * along it and `dz` across it, toward its front.
   */
  readonly load: { f: Flask; dx: number; dz: number }[] = [];
  /** Subtracted from the reading, in whole units of its own (see SCALE_UNIT). */
  tare = 0;
  /** The player's note, written above it; empty for none. */
  note = '';

  constructor(
    /** Where the platform's top center is in the room, and which way the scale faces (see space.ts). */
    public pose: Pose = { ...ORIGIN },
  ) {}

  /** The true weight of everything on the platform, in grams. */
  gross(): number {
    let g = 0;
    for (const { f } of this.load) g += flaskGrams(f);
    return g;
  }

  /** What the display shows: whole units of its own (see SCALE_UNIT) less the tare, or null when overloaded. */
  reading(): number | null {
    const g = this.gross();
    return g > SCALE_MAX ? null : Math.round(g * SCALE_UNIT) - this.tare;
  }

  /** Make the current load read zero. Does nothing while overloaded, like a real scale. */
  zero(): void {
    const g = this.gross();
    if (g <= SCALE_MAX) this.tare = Math.round(g * SCALE_UNIT);
  }

  /** Stand a flask on the platform, dx along it and dz across it from its center, in local units. */
  put(f: Flask, dx: number, dz = 0): void {
    this.remove(f);
    this.load.push({ f, dx, dz });
  }

  /** Take a flask off, if it's on. */
  remove(f: Flask): void {
    const k = this.load.findIndex((l) => l.f === f);
    if (k >= 0) this.load.splice(k, 1);
  }
}
