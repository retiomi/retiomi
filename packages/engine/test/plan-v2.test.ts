// The US module's plan section (Decision 94, criterion 58): its closed-schema validator is generated and committed
// like the pack validators, and the descriptor the module registers names what it owns.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DTS_FILE, JS_FILE, OUTPUT_DIR, write } from '../scripts/gen-plan-validators.mjs';
import { COUNTRY_MODULES, CONTRACT_HOUSEHOLDS, emptyUsPlan, usPlanProblems, US_PATHS } from '../src/index.js';

const tmp = mkdtempSync(path.join(tmpdir(), 'planner-plan-gen-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('the generated plan validator', () => {
  it('regenerating reproduces the committed module and declaration byte for byte (drift gate)', () => {
    write(tmp);
    for (const f of [JS_FILE, DTS_FILE]) expect(readFileSync(path.join(tmp, f), 'utf8')).toBe(readFileSync(path.join(OUTPUT_DIR, f), 'utf8'));
  });

  it('contains no runtime compilation and no import', () => {
    const js = readFileSync(path.join(OUTPUT_DIR, JS_FILE), 'utf8');
    expect(js).not.toMatch(/new Function|\beval\s*\(|\brequire\s*\(|^import /m);
  });
});

describe('the module descriptor', () => {
  it('names its section, its version and the paths it owns, all under its own key', () => {
    const us = COUNTRY_MODULES['us']!;
    expect(us.plan.version).toBe(1);
    expect(us.plan.paths).toEqual([US_PATHS.filingStatus, US_PATHS.benefits, US_PATHS.accountRules, US_PATHS.coverage, US_PATHS.soloPlans]);
    for (const p of us.plan.paths) expect(p.startsWith(`modules.${us.id}.`)).toBe(true);
    expect(us.plan.problems(emptyUsPlan('single'))).toEqual([]);
    expect(usPlanProblems(null)).not.toEqual([]);
  });

  it('every contract household is a version-2 plan whose section passes the schema', () => {
    for (const h of CONTRACT_HOUSEHOLDS) {
      const plan = h.plan();
      expect(plan.schemaVersion).toBe(2);
      expect(COUNTRY_MODULES['us']!.plan.problems(plan.modules['us'])).toEqual([]);
      expect('healthcare' in plan).toBe(false);
    }
  });
});
