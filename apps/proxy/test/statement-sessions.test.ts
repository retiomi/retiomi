import { describe, expect, it } from 'vitest';
import { createMeter, MAX_OPEN_STATEMENTS, MAX_STATEMENT_CALLS, STATEMENT_SESSION_MS } from '../src/metering.js';

// Decision 93 metering: one PDF is one turn however many ranges it has. A file is known by a fingerprint the route computes.
const ID = 'install-0123456789abcdef';
const OTHER = 'other-0123456789abcdef';
const MIN = 60 * 1000;

function meterAt(startIso: string, opts: { daily?: number; monthly?: number; deployment?: number } = {}) {
  let t = Date.parse(startIso);
  const meter = createMeter({ daily: opts.daily ?? 10, monthly: opts.monthly ?? 100, deployment: opts.deployment ?? 1000, clock: () => new Date(t) });
  return { meter, advance: (ms: number) => (t += ms) };
}

describe('statement sessions', () => {
  it('the first request for a file takes one unit and later requests for the same bytes take none', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z');
    for (let i = 0; i < 3; i++) expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.peek(ID)).toEqual({ daily: 1, monthly: 1 });
    // every provider call still counts against the deployment ceiling
    expect(meter.deploymentCount()).toBe(3);
  });

  it('two files with their ranges interleaved are two units', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z');
    for (const file of ['file-a', 'file-b', 'file-a', 'file-b', 'file-a', 'file-b']) expect(meter.takeStatement(ID, file).ok).toBe(true);
    expect(meter.peek(ID).daily).toBe(2);
  });

  it('a range read six minutes after the first takes none (the five-minute turn window does not apply)', () => {
    const { meter, advance } = meterAt('2026-11-03T10:00:00Z');
    meter.takeStatement(ID, 'file-a');
    advance(6 * MIN);
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.peek(ID).daily).toBe(1);
  });

  it('a session ends thirty minutes after its last request, not its first: the fifth range at minute 32 takes none', () => {
    const { meter, advance } = meterAt('2026-11-03T10:00:00Z');
    meter.takeStatement(ID, 'file-a');
    for (let i = 0; i < 4; i++) {
      advance(8 * MIN);
      expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    }
    expect(meter.peek(ID).daily).toBe(1);
  });

  it('the session is gone thirty minutes after its last request: the same bytes then take a new unit', () => {
    const { meter, advance } = meterAt('2026-11-03T10:00:00Z');
    meter.takeStatement(ID, 'file-a');
    advance(10 * MIN);
    meter.takeStatement(ID, 'file-a');
    advance(STATEMENT_SESSION_MS - 1);
    meter.takeStatement(ID, 'file-a');
    expect(meter.peek(ID).daily).toBe(1);
    advance(STATEMENT_SESSION_MS);
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.peek(ID).daily).toBe(2);
  });

  it('refuses the thirteenth provider call of a session and counts nothing for it', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z');
    expect(MAX_STATEMENT_CALLS).toBe(12);
    for (let i = 0; i < 12; i++) expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-a')).toEqual({ ok: false, reason: 'statement-calls' });
    expect(meter.deploymentCount()).toBe(12);
    expect(meter.peek(ID).daily).toBe(1);
  });

  it('refuses a sixth open file for one install, leaves other installs alone, and frees the place when a session ends', () => {
    const { meter, advance } = meterAt('2026-11-03T10:00:00Z');
    expect(MAX_OPEN_STATEMENTS).toBe(5);
    for (let i = 0; i < 5; i++) expect(meter.takeStatement(ID, `file-${i}`).ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-5')).toEqual({ ok: false, reason: 'statement-files' });
    expect(meter.peek(ID).daily).toBe(5);
    expect(meter.takeStatement(ID, 'file-0').ok).toBe(true);
    expect(meter.takeStatement(OTHER, 'file-5').ok).toBe(true);
    advance(STATEMENT_SESSION_MS);
    expect(meter.takeStatement(ID, 'file-5').ok).toBe(true);
  });

  it('an exhausted allowance refuses a new file with the reset time and opens no session; an open file reads on', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z', { daily: 1 });
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-b')).toEqual({ ok: false, reason: 'budget', resetsAt: '2026-11-04T00:00:00.000Z' });
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.deploymentCount()).toBe(2);
  });

  it('shares the daily allowance with assistant turns and does not end a turn in flight', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z', { daily: 3 });
    expect(meter.take(ID, 'turn-aaaaaaaa').ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.take(ID, 'turn-aaaaaaaa').ok).toBe(true);
    expect(meter.peek(ID).daily).toBe(2);
  });

  it('holds every range of an open file to the deployment ceiling', () => {
    const { meter } = meterAt('2026-11-03T10:00:00Z', { deployment: 2 });
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-a').ok).toBe(true);
    expect(meter.takeStatement(ID, 'file-a')).toEqual({ ok: false, reason: 'deployment-ceiling' });
  });
});
