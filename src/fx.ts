import { divRound, MoneyError, pow10, type RoundingMode } from './decimal.ts';
import { currencyExponent, Money } from './money.ts';
import { parseExact, Rate } from './rate.ts';

const FX_RE = /^([A-Z]{3})\/([A-Z]{3}) (\S+)$/;

/**
 * An exchange rate for a currency pair: `"EUR/NOK 11.7352"` is 11.7352 NOK for one EUR. Up to 10
 * decimals, positive. Dates belong to the caller: a rate is always picked for a day.
 */
export class FxRate {
  private constructor(
    /** The currency one unit of which the rate prices (EUR in EUR/NOK). */
    readonly base: string,
    /** The currency the rate is quoted in (NOK in EUR/NOK). */
    readonly quote: string,
    /** Units of `quote` per one unit of `base`, exact. */
    readonly rate: Rate,
  ) {}

  /** `"EUR/NOK 11.7352"`. */
  static parse(s: string): FxRate {
    const m = typeof s === 'string' ? FX_RE.exec(s) : null;
    if (!m)
      throw new MoneyError(
        'invalid_rate',
        `Not an exchange rate: ${JSON.stringify(s)} (write it as "EUR/NOK 11.7352")`,
      );
    return FxRate.of(m[1]!, m[2]!, m[3]!);
  }

  /** `FxRate.of("EUR", "NOK", "11.7352")`, or an exact Rate. */
  static of(base: string, quote: string, rate: string | Rate): FxRate {
    currencyExponent(base);
    currencyExponent(quote);
    let r = rate;
    if (typeof r === 'string') {
      const { num, den } = parseExact(r, 'exchange rate');
      r = Rate.fraction(num, den);
    }
    if (r.isZero() || r.isNegative())
      throw new MoneyError('invalid_rate', `An exchange rate is positive: ${base}/${quote} ${r}`);
    return new FxRate(base, quote, r);
  }

  /** The other way round: EUR/NOK 11.7352 → NOK/EUR 1/11.7352 (exact). */
  invert(): FxRate {
    return new FxRate(this.quote, this.base, Rate.fraction(1n, 1n).divide(this.rate));
  }

  /**
   * A cross rate through a common base: `EUR/NOK` and `EUR/SEK` give `NOK/SEK`, exactly. The bases
   * must match.
   */
  static cross(from: FxRate, to: FxRate): FxRate {
    if (from.base !== to.base)
      throw new MoneyError(
        'currency_mismatch',
        `A cross rate needs one base: ${from.base}/${from.quote} and ${to.base}/${to.quote}`,
      );
    return new FxRate(from.quote, to.quote, to.rate.divide(from.rate));
  }

  /** `"EUR/NOK 11.7352"` (a quotient with no exact form is shown rounded to 10 decimals). */
  toString(): string {
    return `${this.base}/${this.quote} ${this.rate.toFactor()}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

/**
 * Converts money at an explicit exchange rate, rounded once to the target currency's decimals.
 * The pair must fit the money: NOK at EUR/NOK goes to EUR (divides), EUR at EUR/NOK to NOK
 * (multiplies); any other currency is an error.
 */
export function convert(money: Money, fx: FxRate, mode: RoundingMode): Money {
  let to: string;
  let factor: Rate;
  if (money.currency === fx.base) {
    to = fx.quote;
    factor = fx.rate;
  } else if (money.currency === fx.quote) {
    to = fx.base;
    factor = Rate.fraction(1n, 1n).divide(fx.rate);
  } else
    throw new MoneyError(
      'currency_mismatch',
      `${money.currency} cannot be converted at ${fx.base}/${fx.quote}`,
    );
  const num = money.minor * factor.num * pow10(currencyExponent(to));
  const den = factor.den * pow10(money.exponent);
  return Money.of(to, divRound(num, den, mode));
}
