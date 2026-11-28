import {
  divRound,
  formatUnits,
  MoneyError,
  parseDecimal,
  pow10,
  type RoundingMode,
  trimZeros,
} from './decimal.ts';

/** Most decimals a Rate, Price, FxRate or quantity may be written with. */
export const MAX_RATE_DECIMALS = 10;

export const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

/** A decimal string with at most 10 decimals as an exact fraction. */
export function parseExact(s: string, what: string): { num: bigint; den: bigint } {
  const { units, scale } = parseDecimal(s, what);
  if (scale > MAX_RATE_DECIMALS)
    throw new MoneyError(
      'too_many_decimals',
      `A ${what} has at most ${MAX_RATE_DECIMALS} decimals: ${JSON.stringify(s)}`,
    );
  return { num: units, den: pow10(scale) };
}

/** A quantity or a whole number: an exact decimal string (`"1.5"`), a bigint or a safe integer. */
export type Quantity = string | bigint | number;

export function parseQuantity(q: Quantity | Rate): { num: bigint; den: bigint } {
  if (q instanceof Rate) return q;
  if (typeof q === 'string') return parseExact(q, 'quantity');
  if (typeof q === 'bigint') return { num: q, den: 1n };
  if (typeof q === 'number' && Number.isSafeInteger(q)) return { num: BigInt(q), den: 1n };
  throw new MoneyError(
    'invalid_decimal',
    `A quantity is a decimal string or a whole number, never a float: ${String(q)}`,
  );
}

/**
 * A dimensionless rate, kept as an exact factor (a fraction of two bigints): a tax rate, a
 * discount, a proration factor, a ratio. The constructor says the unit: `Rate.percent("25")` and
 * `Rate.factor("0.25")` are the same rate. Up to 10 decimals, sign allowed. Products and quotients
 * of rates lose nothing; a rate is rounded once, where it becomes Money.
 */
export class Rate {
  /** Numerator of the factor. */
  readonly num: bigint;
  /** Denominator, always positive and in lowest terms with `num`. */
  readonly den: bigint;

  private constructor(num: bigint, den: bigint) {
    if (den === 0n) throw new MoneyError('division_by_zero', 'A rate cannot have a zero denominator');
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const g = gcd(num, den) || 1n;
    this.num = num / g;
    this.den = den / g;
  }

  /** A factor: `Rate.factor("0.25")` is a quarter; `Rate.factor(2)` doubles. */
  static factor(v: Quantity): Rate {
    const { num, den } = parseQuantity(v);
    return new Rate(num, den);
  }

  /** A percentage: `Rate.percent("25")` is the factor 0.25; `"12.5"` is 0.125. */
  static percent(v: Quantity): Rate {
    const { num, den } = parseQuantity(v);
    return new Rate(num, den * 100n);
  }

  /** The exact quotient `a / b` of two whole numbers or factors (`Rate.ratio(10, 30)` is 1/3). */
  static ratio(a: Quantity | Rate, b: Quantity | Rate): Rate {
    const x = parseQuantity(a);
    const y = parseQuantity(b);
    if (y.num === 0n) throw new MoneyError('division_by_zero', 'A ratio over zero');
    return new Rate(x.num * y.den, x.den * y.num);
  }

  /** @internal An exact fraction. */
  static fraction(num: bigint, den: bigint): Rate {
    return new Rate(num, den);
  }

  multiply(other: Rate): Rate {
    return new Rate(this.num * other.num, this.den * other.den);
  }

  divide(other: Rate): Rate {
    if (other.num === 0n) throw new MoneyError('division_by_zero', 'Division by a zero rate');
    return new Rate(this.num * other.den, this.den * other.num);
  }

  add(other: Rate): Rate {
    return new Rate(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  subtract(other: Rate): Rate {
    return this.add(other.negate());
  }

  negate(): Rate {
    return new Rate(-this.num, this.den);
  }

  isZero(): boolean {
    return this.num === 0n;
  }

  isNegative(): boolean {
    return this.num < 0n;
  }

  compare(other: Rate): -1 | 0 | 1 {
    const d = this.num * other.den - other.num * this.den;
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  }

  equals(other: Rate): boolean {
    return this.compare(other) === 0;
  }

  /** Whether the factor has an exact decimal form with at most `decimals` decimals. */
  isExact(decimals = MAX_RATE_DECIMALS): boolean {
    return (this.num * pow10(decimals)) % this.den === 0n;
  }

  /** The factor with exactly `decimals` decimals, rounded with `mode`. */
  toFixed(decimals: number, mode: RoundingMode): string {
    return formatUnits(divRound(this.num * pow10(decimals), this.den, mode), decimals);
  }

  /**
   * The factor as the shortest exact decimal (`"0.25"`). A factor with no exact form within 10
   * decimals (1/3) is shown rounded half-up to 10 decimals; the maths keeps the exact fraction.
   */
  toFactor(): string {
    return trimZeros(this.toFixed(MAX_RATE_DECIMALS, 'half-up'));
  }

  /** The rate as a percentage (`"25"` for 0.25), the unit of `taxRate` on the wire. */
  toPercent(): string {
    return new Rate(this.num * 100n, this.den).toFactor();
  }

  /** The factor, `"0.25"`. Wire fields say their unit; use `toPercent()` for a `taxRate`. */
  toString(): string {
    return this.toFactor();
  }

  toJSON(): string {
    return this.toFactor();
  }
}
