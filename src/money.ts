import { CURRENCY_EXPONENTS, type CurrencyExponent } from './currencies.ts';
import { divRound, formatUnits, MoneyError, parseDecimal, type RoundingMode, rescale } from './decimal.ts';
import { gcd, parseQuantity, type Quantity, type Rate } from './rate.ts';

/** Whether `code` is an active ISO 4217 currency with minor units (upper case, e.g. `NOK`). */
export function isCurrency(code: unknown): code is string {
  return typeof code === 'string' && Object.hasOwn(CURRENCY_EXPONENTS, code);
}

/** The currency's ISO 4217 exponent: 0 (JPY), 2 (NOK), 3 (KWD) or 4 (CLF). Unknown codes throw. */
export function currencyExponent(code: string): CurrencyExponent {
  if (!isCurrency(code))
    throw new MoneyError(
      'unknown_currency',
      `Unknown currency ${JSON.stringify(code)} (ISO 4217, upper case)`,
    );
  return CURRENCY_EXPONENTS[code]!;
}

/** The object form, the same as the group's payment service uses. */
export interface MoneyObject {
  currency: string;
  /** The decimal value with the currency's decimals, e.g. `"499.00"`. */
  value: string;
  /** Minor units as a safe integer, e.g. `49900`. */
  minor: number;
}

/**
 * A pattern a canonical-or-input Money string matches (`"NOK 499"`, `"NOK 499.00"`, `"JPY -1200"`),
 * for JSON Schema and form validation. Whether the currency exists and the number of decimals
 * fits it is checked by `Money.parse`.
 */
export const MONEY_PATTERN = '^[A-Z]{3} -?(0|[1-9][0-9]*)(\\.[0-9]+)?$';

const MONEY_RE = /^([A-Z]{3}) (-?(?:0|[1-9]\d*)(?:\.\d+)?)$/;

/** A factor: a Rate, or a whole number (bigint or safe integer). Never a float or a bare string. */
type Factor = Rate | bigint | number;

const factorOf = (f: Factor): { num: bigint; den: bigint } => {
  if (typeof f === 'string')
    throw new MoneyError(
      'invalid_rate',
      `Say the unit: Rate.factor(${JSON.stringify(f)}) or Rate.percent(${JSON.stringify(f)})`,
    );
  return parseQuantity(f);
};

/**
 * An amount in one currency, exact. The canonical form is `"<ISO 4217 code> <decimal>"`:
 * `"NOK 499.00"`, `"ISK 4990"`, `"JPY 1200"`, `"KWD 1.250"`, `"NOK -3.81"`. No thousands
 * separators, `.` as the decimal mark, exactly the currency's decimals, the minus sign right
 * before the digits. Kept as a bigint of minor units; never a float.
 */
export class Money {
  readonly currency: string;
  /** The amount in minor units (øre, cent; yen for JPY). */
  readonly minor: bigint;

  private constructor(currency: string, minor: bigint) {
    this.currency = currency;
    this.minor = minor === 0n ? 0n : minor; // no negative zero
  }

  // -------------------------------------------------------------------------
  // Making money

  /**
   * Parses `"NOK 499.00"`. Fewer decimals than the currency has are fine (`"NOK 499"` is
   * `"NOK 499.00"`), and so are extra decimals that are all zero (`"ISK 4990.00"` is `"ISK 4990"`);
   * a non-zero extra digit is an error, never rounded (`"NOK 4.999"`). An unknown currency is an
   * error.
   */
  static parse(s: string): Money {
    const m = typeof s === 'string' ? MONEY_RE.exec(s) : null;
    if (!m)
      throw new MoneyError(
        'invalid_money',
        `Not money: ${JSON.stringify(s)} (write it as "NOK 499.00": an ISO 4217 code, one space, digits with "." as the decimal mark)`,
      );
    return Money.of(m[1]!, m[2]!);
  }

  /** Like `parse`, null instead of an error. */
  static tryParse(s: unknown): Money | null {
    if (typeof s !== 'string') return null;
    try {
      return Money.parse(s);
    } catch {
      return null;
    }
  }

  /** Whether `s` is valid Money input (canonical, or with fewer decimals or extra zeros). */
  static isMoney(s: unknown): s is string {
    return Money.tryParse(s) !== null;
  }

  /**
   * An amount from a currency and a decimal string (`Money.of("NOK", "499.5")`) or a bigint of
   * minor units (`Money.of("NOK", 49950n)`).
   */
  static of(currency: string, amount: string | bigint): Money {
    const exp = currencyExponent(currency);
    if (typeof amount === 'bigint') return new Money(currency, amount);
    const { units, scale } = parseDecimal(amount, 'decimal amount');
    const minor = rescale(units, scale, exp);
    if (minor === null)
      throw new MoneyError(
        'too_many_decimals',
        `${currency} has ${exp} decimals, got ${JSON.stringify(amount)} (money is never rounded on input)`,
      );
    return new Money(currency, minor);
  }

  /** An amount from minor units: a bigint, or a number that is a safe integer. */
  static fromMinor(currency: string, minor: bigint | number): Money {
    if (typeof minor === 'number' && !Number.isSafeInteger(minor))
      throw new MoneyError('amount_too_large', `Minor units must be a safe integer, got ${minor}`);
    return Money.of(currency, BigInt(minor));
  }

  /** From the object form; `value` wins when both are given and they must agree. */
  static fromObject(o: { currency: string; value?: string; minor?: number | bigint | string }): Money {
    const byValue = o.value !== undefined ? Money.of(o.currency, o.value) : null;
    let byMinor: Money | null = null;
    if (typeof o.minor === 'string') {
      if (!/^-?\d+$/.test(o.minor))
        throw new MoneyError('invalid_money', `Minor units must be whole: ${o.minor}`);
      byMinor = Money.of(o.currency, BigInt(o.minor));
    } else if (o.minor !== undefined) byMinor = Money.fromMinor(o.currency, o.minor);
    if (byValue && byMinor && byValue.minor !== byMinor.minor)
      throw new MoneyError('invalid_money', `value ${o.value} and minor ${o.minor} disagree`);
    const m = byValue ?? byMinor;
    if (!m) throw new MoneyError('invalid_money', 'Money needs a value or minor units');
    return m;
  }

  static zero(currency: string): Money {
    return Money.of(currency, 0n);
  }

  /** The sum of amounts in one currency. Empty needs `currency`; mixed currencies throw. */
  static sum(items: Iterable<Money>, currency?: string): Money {
    let total: Money | null = currency ? Money.zero(currency) : null;
    for (const m of items) total = total ? total.add(m) : m;
    if (!total) throw new MoneyError('invalid_money', 'The sum of nothing needs a currency');
    return total;
  }

  // -------------------------------------------------------------------------
  // Reading it

  /** The currency's decimals. */
  get exponent(): CurrencyExponent {
    return currencyExponent(this.currency);
  }

  /** The decimal value with exactly the currency's decimals: `"499.00"`, `"1200"`, `"-3.81"`. */
  get value(): string {
    return formatUnits(this.minor, this.exponent);
  }

  /** Minor units as a number; throws past 2^53 − 1, where a number stops being exact. */
  get minorNumber(): number {
    if (this.minor > BigInt(Number.MAX_SAFE_INTEGER) || this.minor < BigInt(Number.MIN_SAFE_INTEGER))
      throw new MoneyError(
        'amount_too_large',
        `${this.toString()} has more minor units than a number holds exactly; use .minor (bigint)`,
      );
    return Number(this.minor);
  }

  /** `"NOK 499.00"`. */
  toString(): string {
    return `${this.currency} ${this.value}`;
  }

  /** The canonical string, so JSON carries `"NOK 499.00"`. */
  toJSON(): string {
    return this.toString();
  }

  /** `{ currency: "NOK", value: "499.00", minor: 49900 }`. */
  toObject(): MoneyObject {
    return { currency: this.currency, value: this.value, minor: this.minorNumber };
  }

  /**
   * For people: `Intl.NumberFormat` with the currency's decimals (`"kr 499,00"` in nb-NO,
   * `"NOK 499.00"` in en-GB). Options are passed on; the fraction digits default to the currency's.
   */
  format(locale?: string | string[], options?: Intl.NumberFormatOptions): string {
    const exp = this.exponent;
    const nf = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: this.currency,
      minimumFractionDigits: exp,
      maximumFractionDigits: exp,
      ...options,
    });
    // A decimal string keeps big amounts exact in engines with Intl.NumberFormat v3.
    return nf.format(this.value as `${number}`);
  }

  // -------------------------------------------------------------------------
  // Same-currency maths

  private same(other: Money): Money {
    if (!(other instanceof Money)) throw new MoneyError('invalid_money', 'Expected Money');
    if (other.currency !== this.currency)
      throw new MoneyError(
        'currency_mismatch',
        `${this.currency} and ${other.currency} cannot be added or compared without an exchange rate`,
      );
    return other;
  }

  /** Whether both are in the same currency (never throws). */
  sameCurrency(other: Money): boolean {
    return other.currency === this.currency;
  }

  add(other: Money): Money {
    return new Money(this.currency, this.minor + this.same(other).minor);
  }

  subtract(other: Money): Money {
    return new Money(this.currency, this.minor - this.same(other).minor);
  }

  negate(): Money {
    return new Money(this.currency, -this.minor);
  }

  abs(): Money {
    return this.minor < 0n ? this.negate() : this;
  }

  isZero(): boolean {
    return this.minor === 0n;
  }

  isNegative(): boolean {
    return this.minor < 0n;
  }

  isPositive(): boolean {
    return this.minor > 0n;
  }

  /** −1, 0 or 1. Throws across currencies. */
  compare(other: Money): -1 | 0 | 1 {
    const o = this.same(other).minor;
    return this.minor < o ? -1 : this.minor > o ? 1 : 0;
  }

  /** Same currency and amount. Across currencies it is false (EUR 1 is not NOK 1); never throws. */
  equals(other: Money): boolean {
    return other instanceof Money && other.currency === this.currency && other.minor === this.minor;
  }

  greaterThan(other: Money): boolean {
    return this.compare(other) > 0;
  }

  lessThan(other: Money): boolean {
    return this.compare(other) < 0;
  }

  // -------------------------------------------------------------------------
  // Where rounding happens: always with a named mode

  /** The amount times a factor (a Rate or a whole number), rounded once. */
  multiply(factor: Factor, mode: RoundingMode): Money {
    const r = factorOf(factor);
    return new Money(this.currency, divRound(this.minor * r.num, r.den, mode));
  }

  /** The amount divided by a divisor, rounded once. To split without losing øre, use `allocate`. */
  divide(divisor: Factor, mode: RoundingMode): Money {
    const r = factorOf(divisor);
    if (r.num === 0n) throw new MoneyError('division_by_zero', 'Division by zero');
    return new Money(this.currency, divRound(this.minor * r.den, r.num, mode));
  }

  /**
   * Splits the amount by `ratios` without losing or inventing a minor unit: the parts always sum to
   * the amount. Largest remainder: every part gets its share rounded toward zero, then the minor
   * units left go one each to the parts with the largest remainders, ties to the earliest.
   * `NOK 100.00` by `[1, 1, 1]` is 33.34, 33.33, 33.33.
   */
  allocate(ratios: readonly (Rate | Quantity)[]): Money[] {
    if (!ratios.length) throw new MoneyError('invalid_ratios', 'allocate needs at least one ratio');
    const rs = ratios.map((r) => parseQuantity(r));
    if (rs.some((r) => r.num < 0n)) throw new MoneyError('invalid_ratios', 'Ratios cannot be negative');
    // Common denominator: every ratio as a whole number over `den`.
    let den = 1n;
    for (const r of rs) den = (den / gcd(den, r.den)) * r.den;
    const weights = rs.map((r) => r.num * (den / r.den));
    const total = weights.reduce((a, b) => a + b, 0n);
    if (total === 0n) throw new MoneyError('invalid_ratios', 'Ratios cannot all be zero');
    const sign = this.minor < 0n ? -1n : 1n;
    const amount = this.minor * sign;
    const parts = weights.map((w) => (amount * w) / total);
    const remainders = weights.map((w, i) => ({ i, r: (amount * w) % total }));
    let left = amount - parts.reduce((a, b) => a + b, 0n);
    remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
    for (let k = 0; left > 0n; k++, left--) parts[remainders[k % remainders.length]!.i]! += 1n;
    return parts.map((p) => new Money(this.currency, p * sign));
  }

  /** `allocate` into `n` equal parts. */
  split(n: number): Money[] {
    if (!Number.isSafeInteger(n) || n < 1)
      throw new MoneyError('invalid_ratios', 'split needs a whole number ≥ 1');
    return this.allocate(Array.from({ length: n }, () => 1n));
  }
}

/**
 * Sums per currency, never across. Sorted by currency code, so the order is stable and says
 * nothing about size.
 */
export function sumByCurrency(items: Iterable<Money | null | undefined>): Money[] {
  const m = new Map<string, Money>();
  for (const i of items) {
    if (!i) continue;
    const prev = m.get(i.currency);
    m.set(i.currency, prev ? prev.add(i) : i);
  }
  return [...m.values()].sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0));
}
