// Seeded generator: deterministic for a seed, uniform and normal moments right over 100k draws, lognormal
// parameters reproduce the requested arithmetic mean and deviation.

import { describe, expect, it } from 'vitest';
import { createRng, lognormalParams, lognormalReturnPct } from '../src/random.js';

describe('seeded random', () => {
  it('the same seed gives the same stream; a different seed a different one', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const sa = Array.from({ length: 20 }, () => a.nextU32());
    const sb = Array.from({ length: 20 }, () => b.nextU32());
    const sc = Array.from({ length: 20 }, () => c.nextU32());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    expect(() => createRng(1.5)).toThrow(/integer/);
  });

  it('uniform draws have mean 0.5 and variance 1/12 over 100k draws', () => {
    const r = createRng(7);
    const n = 100_000;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const u = r.nextFloat();
      expect(u >= 0 && u < 1).toBe(true);
      sum += u;
      sq += u * u;
    }
    const mean = sum / n;
    const variance = sq / n - mean * mean;
    expect(mean).toBeCloseTo(0.5, 2);
    expect(variance).toBeCloseTo(1 / 12, 2);
  });

  it('normal draws have mean 0 and variance 1 over 100k draws', () => {
    const r = createRng(99);
    const n = 100_000;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const z = r.nextNormal();
      sum += z;
      sq += z * z;
    }
    const mean = sum / n;
    const variance = sq / n - mean * mean;
    expect(Math.abs(mean)).toBeLessThan(0.01);
    expect(Math.abs(variance - 1)).toBeLessThan(0.02);
  });

  it('lognormal returns reproduce the arithmetic mean and deviation', () => {
    const r = createRng(5);
    const p = lognormalParams(7.5, 12);
    const n = 200_000;
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const x = lognormalReturnPct(r.nextNormal(), p);
      sum += x;
      sq += x * x;
    }
    const mean = sum / n;
    const sd = Math.sqrt(sq / n - mean * mean);
    expect(mean).toBeCloseTo(7.5, 0);
    expect(Math.abs(sd - 12)).toBeLessThan(0.15);
    expect(lognormalReturnPct(0, lognormalParams(3, 0))).toBeCloseTo(3, 10);
    expect(() => lognormalParams(-100, 1)).toThrow(/lognormal/);
  });
});
