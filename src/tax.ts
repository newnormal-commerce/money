import type { RoundingMode } from './decimal.ts';
import { MoneyError } from './decimal.ts';
import { Money } from './money.ts';
import type { Rate } from './rate.ts';

/**
 * The tax on one net amount: `net × rate`, rounded once. The rate is a fraction
 * (`Rate.percent("25")`). Line-level tax is this, called per line.
 */
export function taxOf(net: Money, rate: Rate, mode: RoundingMode): Money {
  return net.multiply(rate, mode);
}

export interface TaxBreakdownLine {
  rate: Rate;
  /** The sum of the net amounts taxed at `rate`. */
  taxable: Money;
  /** The tax at `rate`, rounded once on `taxable`. */
  tax: Money;
}

export interface TaxBreakdown {
  lines: TaxBreakdownLine[];
  /** Sum of the taxable amounts. */
  net: Money;
  /** Sum of the per-rate taxes. */
  tax: Money;
  /** `net + tax`. */
  gross: Money;
}

/**
 * Document-level tax (EN 16931 style): sums the taxable amount per rate, then rounds the tax once
 * per rate. Lines must share one currency. Sorted by rate, lowest first.
 */
export function taxByRate(
  lines: readonly { net: Money; rate: Rate }[],
  mode: RoundingMode,
  currency?: string,
): TaxBreakdown {
  const cur = currency ?? lines[0]?.net.currency;
  if (!cur) throw new MoneyError('invalid_money', 'A tax breakdown of no lines needs a currency');
  const groups = new Map<string, { rate: Rate; taxable: Money }>();
  for (const l of lines) {
    const rate = l.rate;
    const key = `${rate.num}/${rate.den}`;
    const g = groups.get(key);
    if (g) g.taxable = g.taxable.add(l.net);
    else groups.set(key, { rate, taxable: Money.zero(cur).add(l.net) });
  }
  const out = [...groups.values()]
    .sort((a, b) => a.rate.compare(b.rate))
    .map((g) => ({ ...g, tax: taxOf(g.taxable, g.rate, mode) }));
  const net = Money.sum(
    out.map((l) => l.taxable),
    cur,
  );
  const tax = Money.sum(
    out.map((l) => l.tax),
    cur,
  );
  return { lines: out, net, tax, gross: net.add(tax) };
}
