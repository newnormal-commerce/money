import { divRound, formatUnits, MoneyError, pow10, type RoundingMode } from './decimal.ts';
import { currencyExponent, Money } from './money.ts';
import { MAX_RATE_DECIMALS, parseExact, parseQuantity, type Quantity, Rate } from './rate.ts';

const PRICE_RE = /^([A-Z]{3}) (\S+)$/;

/**
 * A unit price with a currency and more precision than money has (usage pricing: `"NOK 0.0035"`
 * per API call; a daily rate for proration). Up to 10 decimals, sign allowed. Prices add up within
 * one currency, but a Price is never added to Money: it becomes Money in one place,
 * `times(quantity, mode)`, rounded once.
 */
export class Price {
  private constructor(
    readonly currency: string,
    /** The amount per unit as an exact fraction of major units. */
    readonly amount: Rate,
  ) {}

  /** `"NOK 0.0035"`. */
  static parse(s: string): Price {
    const m = typeof s === 'string' ? PRICE_RE.exec(s) : null;
    if (!m)
      throw new MoneyError('invalid_money', `Not a price: ${JSON.stringify(s)} (write it as "NOK 0.0035")`);
    return Price.of(m[1]!, m[2]!);
  }

  /** A price from a currency and a decimal string with up to 10 decimals. */
  static of(currency: string, amount: string): Price {
    currencyExponent(currency);
    const { num, den } = parseExact(amount, 'price');
    return new Price(currency, Rate.fraction(num, den));
  }

  /** Money as a price per unit (`NOK 499.00` per unit). */
  static fromMoney(m: Money): Price {
    return new Price(m.currency, Rate.fraction(m.minor, pow10(m.exponent)));
  }

  /** The exact price of one unit when `total` is spread over `units` (a monthly price per day). */
  static per(total: Money, units: Quantity): Price {
    const q = parseQuantity(units);
    if (q.num === 0n) throw new MoneyError('division_by_zero', 'A price per zero units');
    return new Price(total.currency, Rate.fraction(total.minor * q.den, pow10(total.exponent) * q.num));
  }

  private same(other: Price): void {
    if (other.currency !== this.currency)
      throw new MoneyError(
        'currency_mismatch',
        `${this.currency} and ${other.currency} prices cannot be added`,
      );
  }

  add(other: Price): Price {
    this.same(other);
    return new Price(this.currency, this.amount.add(other.amount));
  }

  subtract(other: Price): Price {
    this.same(other);
    return new Price(this.currency, this.amount.subtract(other.amount));
  }

  /** The price times a dimensionless rate (a discount, a markup), still a Price. */
  scale(rate: Rate): Price {
    return new Price(this.currency, this.amount.multiply(rate));
  }

  /** The price of `quantity` units (`"1.5"`, `3`, `3n`), rounded once to the currency's decimals. */
  times(quantity: Quantity, mode: RoundingMode): Money {
    const q = parseQuantity(quantity);
    const exp = currencyExponent(this.currency);
    const num = this.amount.num * q.num * pow10(exp);
    return Money.of(this.currency, divRound(num, this.amount.den * q.den, mode));
  }

  /**
   * `"NOK 0.0035"`: at least the currency's decimals, more only where the price has them (a
   * quotient with no exact form within 10 decimals is shown rounded half-up to 10).
   */
  toString(): string {
    let decimals: number = currencyExponent(this.currency);
    while (decimals < MAX_RATE_DECIMALS && !this.amount.isExact(decimals)) decimals++;
    const units = divRound(this.amount.num * pow10(decimals), this.amount.den, 'half-up');
    return `${this.currency} ${formatUnits(units, decimals)}`;
  }

  toJSON(): string {
    return this.toString();
  }
}
