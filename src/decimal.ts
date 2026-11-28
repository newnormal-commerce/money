/**
 * Exact decimal arithmetic on bigint: a value is a numerator over a positive denominator (a
 * rational), and rounding happens once, where a result becomes Money. No floats anywhere.
 */

/** How a value is rounded where it becomes Money (or a fixed number of decimals). */
export type RoundingMode = 'half-up' | 'half-even' | 'down' | 'up';

/**
 * `half-up`: half away from zero, the commercial rounding customers expect on invoices and quotes.
 * `half-even` (banker's rounding) is there for ledgers that ask for it; `down` is toward zero and
 * `up` away from zero.
 */
export const ROUNDING_MODES: readonly RoundingMode[] = ['half-up', 'half-even', 'down', 'up'];

/** The rounding for customer-facing amounts: half away from zero. */
export const DEFAULT_ROUNDING: RoundingMode = 'half-up';

/** Machine-readable error codes, the same as the group's payment service returns. */
export type MoneyErrorCode =
  | 'invalid_money'
  | 'invalid_decimal'
  | 'unknown_currency'
  | 'too_many_decimals'
  | 'currency_mismatch'
  | 'amount_too_large'
  | 'invalid_rounding'
  | 'division_by_zero'
  | 'invalid_ratios'
  | 'invalid_rate';

export class MoneyError extends Error {
  constructor(
    readonly code: MoneyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MoneyError';
  }
}

export const pow10 = (n: number): bigint => 10n ** BigInt(n);

const abs = (n: bigint) => (n < 0n ? -n : n);

export function assertRounding(mode: unknown): asserts mode is RoundingMode {
  if (!ROUNDING_MODES.includes(mode as RoundingMode))
    throw new MoneyError(
      'invalid_rounding',
      `Rounding mode must be one of ${ROUNDING_MODES.join(', ')}, got ${String(mode)}`,
    );
}

/** num / den rounded to an integer with `mode`. `den` may be negative; it must not be zero. */
export function divRound(num: bigint, den: bigint, mode: RoundingMode): bigint {
  assertRounding(mode);
  if (den === 0n) throw new MoneyError('division_by_zero', 'Division by zero');
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const negative = num < 0n;
  const n = abs(num);
  let q = n / den;
  const r = n % den;
  if (r !== 0n) {
    const twice = 2n * r;
    const away =
      mode === 'up' ||
      (mode === 'half-up' && twice >= den) ||
      (mode === 'half-even' && (twice > den || (twice === den && q % 2n === 1n)));
    if (away) q += 1n;
  }
  return negative ? -q : q;
}

const DECIMAL_RE = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?$/;

/** A plain decimal string: digits, optional `-`, optional `.` and decimals. */
export interface ParsedDecimal {
  /** The value times 10^scale. */
  units: bigint;
  /** How many decimals the string had. */
  scale: number;
}

/**
 * Parses `-12.345` exactly. No thousands separators, no exponent, no `+`, no leading zeros, `.`
 * as the decimal mark, at least one digit before it.
 */
export function parseDecimal(s: string, what = 'decimal'): ParsedDecimal {
  const m = typeof s === 'string' ? DECIMAL_RE.exec(s) : null;
  if (!m)
    throw new MoneyError(
      'invalid_decimal',
      `Not a ${what}: ${JSON.stringify(s)} (digits with "." as the decimal mark, no separators)`,
    );
  const frac = m[3] ?? '';
  const units = BigInt(`${m[2]}${frac}`);
  return { units: m[1] ? -units : units, scale: frac.length };
}

/** `units / 10^scale` as a decimal string with exactly `scale` decimals. */
export function formatUnits(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = abs(units)
    .toString()
    .padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  const frac = scale ? `.${digits.slice(digits.length - scale)}` : '';
  return `${negative ? '-' : ''}${int}${frac}`;
}

/**
 * `units / 10^scale` as units of `10^-decimals`, when that is exact: extra decimals are accepted
 * only when they are all zero (`"4.990"` as 2 decimals is 499). Null when a non-zero digit would be
 * lost.
 */
export function rescale(units: bigint, scale: number, decimals: number): bigint | null {
  if (scale <= decimals) return units * pow10(decimals - scale);
  const f = pow10(scale - decimals);
  return units % f === 0n ? units / f : null;
}

/** Drops trailing zero decimals: `1.2500` → `1.25`, `3.000` → `3`. */
export function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}
