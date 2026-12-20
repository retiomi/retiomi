import { describe, expect, it } from 'vitest';
import { ciMs, ciScale } from './ci-scale';
import { WATCHDOG_LIMIT_MS } from './setup-yield';

describe('time limits on the hosted CI runner (issue 159)', () => {
  it('leaves every limit as written where CI is unset or empty', () => {
    expect(ciScale({})).toBe(1);
    expect(ciScale({ CI: '' })).toBe(1);
    expect(ciMs(45_000, {})).toBe(45_000);
    expect(ciMs(45_000, { CI: '' })).toBe(45_000);
  });

  it('triples a limit where CI is set', () => {
    expect(ciScale({ CI: 'true' })).toBe(3);
    expect(ciScale({ CI: '1' })).toBe(3);
    expect(ciMs(45_000, { CI: 'true' })).toBe(135_000);
    expect(ciMs(15_000, { CI: 'true' })).toBe(45_000);
  });

  it('reads this process by default, and the stretch watchdog every test file loads uses it', () => {
    const onCi = Boolean(process.env['CI']);
    expect(ciScale()).toBe(onCi ? 3 : 1);
    expect(WATCHDOG_LIMIT_MS).toBe(onCi ? 45_000 : 15_000);
  });
});
