/**
 * Money is always an integer number of paisa (1 rupee = 100 paisa). Never floats.
 */

export const VAT_RATE_PERCENT = 13;

/** Integer division rounded half up (half away from zero for negatives). */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError('denominator must be positive');
  if (numerator < 0) return -divRoundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** VAT contained in a VAT-inclusive amount: round_half_up(amount × 13 / 113). */
export function vatFromInclusive(amountPaisa: number, ratePercent = VAT_RATE_PERCENT): number {
  return divRoundHalfUp(amountPaisa * ratePercent, 100 + ratePercent);
}

export function assertPaisa(n: number, what = 'amount'): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} must be a whole number of paisa`);
}

/** Groups digits the Nepali way: 1,23,45,678. */
function groupNepali(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  let rest = intPart.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(',')},${last3}`;
}

/**
 * Formats paisa as rupees: "Rs 3,450" (whole rupees) or "Rs 729.73".
 * `always2` forces two decimals ("Rs 7,200.00").
 */
export function formatRs(paisa: number, opts: { always2?: boolean; sign?: boolean } = {}): string {
  assertPaisa(paisa);
  const neg = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const ps = abs % 100;
  const decimals = opts.always2 || ps !== 0 ? `.${String(ps).padStart(2, '0')}` : '';
  const sign = neg ? '− ' : opts.sign && paisa > 0 ? '+ ' : '';
  return `${sign}Rs ${groupNepali(String(rupees))}${decimals}`;
}

/**
 * Parses what a person types ("3,450", "Rs 729.73", "1200.5") into paisa.
 * Returns null when it is not a valid non-negative amount with at most 2 decimals.
 */
export function parseRs(input: string): number | null {
  const s = input.replace(/rs\.?/i, '').replace(/[,\s]/g, '');
  if (!/^\d{1,10}(\.\d{0,2})?$/.test(s)) return null;
  const [r, p = ''] = s.split('.');
  return Number(r) * 100 + Number(p.padEnd(2, '0') || '0');
}

/**
 * Splits `total` across `weights` in proportion, so the parts add up to exactly `total`
 * (largest-remainder method; ties go to the earlier item). Used to share a bill discount
 * across lines by their price.
 */
export function allocate(total: number, weights: number[]): number[] {
  assertPaisa(total);
  if (weights.length === 0) return [];
  weights.forEach((w) => assertPaisa(w, 'weight'));
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (sum <= 0n) {
    const out = weights.map(() => 0);
    out[0] = total;
    return out;
  }
  // Exact integer arithmetic: part_i = floor(total × w_i / sum), remainder by largest fraction.
  const T = BigInt(total);
  const parts = weights.map((w) => {
    const num = T * BigInt(w);
    return { q: num / sum, r: num % sum };
  });
  let left = T - parts.reduce((a, p) => a + p.q, 0n);
  const order = parts
    .map((p, i) => ({ i, r: p.r }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const { i } of order) {
    if (left <= 0n) break;
    parts[i]!.q += 1n;
    left -= 1n;
  }
  return parts.map((p) => Number(p.q));
}

/**
 * Splits a line's net amount over its units so that the per-unit amounts add up exactly:
 * the amount refunded for returning units `already+1 … already+qty` of `sold`.
 */
export function unitShare(lineNet: number, sold: number, already: number, qty: number): number {
  const upTo = (q: number) => divRoundHalfUp(lineNet * q, sold);
  return upTo(already + qty) - upTo(already);
}
