// Lever names, descriptions and the "applies because" lines are partly built at run time from the household's
// numbers, so the code gate cannot see them whole. Price the catalogue for the fixture household and check every
// string the panel shows. Labels of levers that do not apply here are literals the code gate reads.
import { describe, expect, it } from 'vitest';
import { priceLevers } from '@planner/engine';
import { fixtureHousehold } from '../../engine/test/fixtures/household.js';
import { fixturePacks } from '../../engine/test/fixtures/packs.js';
import { describeHits, findAdvice } from '../src/index.js';

describe('lever text', () => {
  it('no lever row the panel shows reads as advice', () => {
    const r = priceLevers(fixtureHousehold(), fixturePacks(), { band: 'expected', startYear: 2026 });
    const texts = [...r.beliefs, ...r.choices].flatMap((row) => [row.label, row.description, row.applicableBecause]);
    const hits = texts.flatMap((t) => findAdvice(t).map((h) => describeHits([h])));
    expect(hits).toEqual([]);
    expect(texts.length).toBeGreaterThan(60);
  });

});
