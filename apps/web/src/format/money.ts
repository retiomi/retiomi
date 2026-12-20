// Display formatting only. Rounding happens here and nowhere earlier (CONVENTIONS 10).

export function formatMoney(dollars: number, options: { compact?: boolean; signed?: boolean } = {}): string {
  if (!Number.isFinite(dollars)) return 'n/a';
  const sign = dollars < 0 ? '-' : options.signed && dollars > 0 ? '+' : '';
  const abs = Math.abs(dollars);
  if (options.compact) {
    if (abs >= 1e9) return `${sign}$${trim(abs / 1e9)}B`;
    if (abs >= 1e6) return `${sign}$${trim(abs / 1e6)}M`;
    if (abs >= 1e3) return `${sign}$${trim(abs / 1e3)}k`;
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

function trim(n: number): string {
  const s = n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2);
  // only trailing zeros after a decimal point go: 920 stays "920" (it used to read "92", a tenth of the value)
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

export function formatPct(pct: number, digits = 1): string {
  if (!Number.isFinite(pct)) return 'n/a';
  return `${pct.toFixed(digits)}%`;
}

export function formatYears(years: number | null): string {
  if (years === null || !Number.isFinite(years)) return 'never';
  if (years >= 200) return 'over 200 years';
  return `${years >= 20 ? Math.round(years) : years.toFixed(1)} years`;
}



/** The label beside every estate figure after the heirs' tax (Decision 102), e.g. "after the heirs' tax at 24%". */
export function afterHeirsTax(ratePct: number): string {
  return `after the heirs' tax at ${Number(ratePct.toFixed(2))}%`;
}

/** "in 2066 dollars": the short future-dollar label a headline carries (docs/design.md 2.22). */
export function inYearDollars(year: number): string {
  return `in ${year} dollars`;
}

/** A percent as a natural frequency out of 100 (docs/design.md 4.5): 87.4 is 87, never 0 or 100 unless it is. */
export function outOf100(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  const n = Math.round(pct);
  if (n === 100 && pct < 100) return 99;
  if (n === 0 && pct > 0) return 1;
  return n;
}

/** The headline row's one assumption line: band, return, inflation and the deflator, in words. */
export function assumptionSentence(band: string, nominalReturnPct: number, inflationPct: number, deflatorPct: number, deflatorName: 'general' | 'lived'): string {
  return `${bandWord(band)} band: ${formatPct(nominalReturnPct)} a year return before inflation, ${formatPct(inflationPct)} inflation. Future dollars are deflated at ${formatPct(deflatorPct)} a year (${deflatorName === 'lived' ? 'prices as households feel them' : 'general inflation'}).`;
}



export function bandWord(band: string): string {
  return band === 'pessimistic' ? 'Pessimistic' : band === 'optimistic' ? 'Optimistic' : 'Expected';
}

/**
 * What a money box shows while the user types: digits grouped in thousands, an optional leading minus, decimals kept
 * as typed (at most two). Anything that is not a digit, a dot or a minus is dropped, so a pasted "$1,500,000" reads
 * back as "1,500,000".
 */
export function formatMoneyInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.-]/g, '');
  const negative = cleaned.startsWith('-');
  const unsigned = cleaned.replace(/-/g, '');
  const dot = unsigned.indexOf('.');
  const intPart = (dot === -1 ? unsigned : unsigned.slice(0, dot)).replace(/^0+(?=\d)/, '');
  const decPart = dot === -1 ? null : unsigned.slice(dot + 1).replace(/\./g, '').slice(0, 2);
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}${decPart === null ? '' : `.${decPart}`}`;
}

/**
 * The number a money box holds: "$1,500,000" is 1500000, "2.5k" is 2500, "1.2m" is 1200000, "" is undefined and
 * anything else is NaN so the caller can show an error instead of guessing.
 */
export function parseMoneyInput(raw: string): number | undefined {
  const text = raw.replace(/[$,\s]/g, '').toLowerCase();
  if (text === '' || text === '-') return undefined;
  const m = /^(-?\d*\.?\d+)([km])?$/.exec(text);
  if (!m) return Number.NaN;
  const n = Number(m[1]);
  return m[2] === 'k' ? n * 1_000 : m[2] === 'm' ? n * 1_000_000 : n;
}

/** "12.5%" or "12.5" is 12.5; "" is undefined; anything else is NaN. */
export function parseNumberInput(raw: string): number | undefined {
  const text = raw.replace(/[%,\s]/g, '');
  if (text === '' || text === '-') return undefined;
  return /^-?\d*\.?\d+$/.test(text) ? Number(text) : Number.NaN;
}
