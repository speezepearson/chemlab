import { describe, expect, it } from 'vitest';
import { ATOM_WEIGHT } from '../chem/atoms';
import { pairOf, singleOf } from '../chem/species';
import { CAP, N_FLASKS } from './config';
import { Flask } from './flask';
import { GLASS_ERROR, GLASS_GRAMS, SCALE_MAX, SCALE_UNIT, Scale, flaskGrams, glassGrams } from './scale';

const flask = (i: number, atoms = 0) => {
  const f = new Flask(CAP);
  f.glass = glassGrams(i);
  f.setMolecules(singleOf('R'), atoms);
  return f;
};

describe('flask weights', () => {
  it('are near 100 g, differ from flask to flask, and stay the same between games', () => {
    const w = Array.from({ length: N_FLASKS }, (_, i) => glassGrams(i));
    for (const g of w) expect(Math.abs(g - GLASS_GRAMS)).toBeLessThanOrEqual(GLASS_ERROR);
    expect(new Set(w.map(Math.round)).size).toBeGreaterThan(N_FLASKS / 2);
    expect(glassGrams(3)).toBe(w[3]);
  });

  it('count fluid at 1 kg per billion atoms of weight 1', () => {
    const f = flask(0, CAP);
    expect(flaskGrams(f) - f.glass).toBeCloseTo(1000 * ATOM_WEIGHT.R);
  });

  it("weigh a molecule as its atoms' weights together", () => {
    const f = flask(0);
    f.setMolecules(pairOf('G', 'K'), CAP / 2);
    expect(flaskGrams(f) - f.glass).toBeCloseTo(500 * (ATOM_WEIGHT.G + ATOM_WEIGHT.K));
  });
});

describe('Scale', () => {
  /** What the scale reads for `g` grams, in whole units of its own. */
  const reads = (g: number) => Math.round(g * SCALE_UNIT);

  it('reads in a unit of its own, not grams, so a full flask of anything reads no round number', () => {
    expect(SCALE_UNIT).toBeGreaterThan(0);
    for (const w of Object.values(ATOM_WEIGHT)) expect(reads(1000 * w) % 10, `${w}`).not.toBe(0);
  });

  it('reads whole units of everything on it', () => {
    const sc = new Scale();
    expect(sc.reading()).toBe(0);
    const a = flask(0, CAP / 4);
    sc.put(a, -40);
    sc.put(flask(1), 40);
    const fluid = 250 * ATOM_WEIGHT.R;
    expect(sc.reading()).toBe(reads(glassGrams(0) + fluid + glassGrams(1)));
    sc.put(a, 10); // moving a flask along the platform doesn't weigh it twice
    expect(sc.reading()).toBe(reads(glassGrams(0) + fluid + glassGrams(1)));
    sc.remove(a);
    expect(sc.reading()).toBe(reads(glassGrams(1)));
  });

  it('tares to weigh just the fluid', () => {
    const sc = new Scale();
    const f = flask(5);
    sc.put(f, 0);
    sc.zero();
    expect(sc.reading()).toBe(0);
    f.setMolecules(singleOf('R'), CAP * 0.123);
    expect(sc.reading()).toBe(reads(glassGrams(5) + 123 * ATOM_WEIGHT.R) - reads(glassGrams(5)));
    sc.remove(f);
    expect(sc.reading()).toBe(-reads(glassGrams(5)));
  });

  it('reads OVER past its capacity, and will not tare there', () => {
    const sc = new Scale();
    const heavy = { ...flask(0, CAP), glass: SCALE_MAX } as Flask;
    sc.put(heavy, 0);
    expect(sc.reading()).toBeNull();
    sc.zero();
    expect(sc.tare).toBe(0);
  });
});
