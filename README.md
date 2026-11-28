# @newnormal/money

One money format: `"NOK 499.00"`. An ISO 4217 code, one space, the amount with exactly the
currency's decimals. Exact maths on bigint, rounding only where you say so, never a float.
Zero dependencies; runs on Bun, Node, Deno and edge runtimes.

```sh
bun add @newnormal/money   # or: npm i @newnormal/money
```

```ts
import { convert, DEFAULT_ROUNDING, FxRate, Money, Price, Rate } from '@newnormal/money';

const price = Money.parse('NOK 499'); // NOK 499.00
price.toString(); // "NOK 499.00"
price.toObject(); // { currency: "NOK", value: "499.00", minor: 49900 }
Money.parse('JPY 1200').minor; // 1200n (JPY has no decimals)
Money.parse('ISK 4990.00'); // ISK 4990 (extra zeros are fine)
Money.parse('NOK 4.999'); // throws too_many_decimals: never rounded

price.add(Money.parse('NOK 1')); // NOK 500.00
price.add(Money.parse('SEK 1')); // throws currency_mismatch
Money.parse('EUR 1').equals(Money.parse('NOK 1')); // false

Money.parse('NOK 100').allocate([1, 1, 1]); // NOK 33.34, NOK 33.33, NOK 33.33
price.multiply(Rate.percent('25'), 'half-up'); // NOK 124.75
convert(Money.parse('EUR 10'), FxRate.parse('EUR/NOK 11.7352'), DEFAULT_ROUNDING); // NOK 117.35
Price.parse('NOK 0.0035').times(1000, 'half-up'); // NOK 3.50
price.format('nb-NO'); // "499,00 kr"
```

## The rules

1. Canonical Money is `"<ISO 4217 code> <decimal>"`: `"NOK 499.00"`, `"ISK 4990"`, `"JPY 1200"`,
   `"KWD 1.250"`, `"NOK -3.81"`. No thousands separators, `.` as the decimal mark, exactly the
   currency's decimals on output, the minus sign right before the digits.
2. Input may have fewer decimals (`"NOK 499"` is `"NOK 499.00"`), and extra decimals that are all
   zero (`"ISK 4990.00"` is `"ISK 4990"`). A non-zero digit past the currency's decimals is an
   error (`"NOK 4.999"`), never rounded. An unknown currency is an error.
3. One versioned ISO 4217 exponent table (`ISO_4217_VERSION`, from the SIX list of that date):
   exponents 0, 2, 3 and 4.
4. Maths is exact: bigint minor units, products and quotients as exact fractions, rounded once
   where the result becomes Money, with a named mode: `half-up` (half away from zero, the default
   for customer-facing amounts, `DEFAULT_ROUNDING`), `half-even`, `down` (toward zero) or `up`.
5. Amounts in different currencies are never added or compared (`compare`, `add`, `subtract`
   throw; `equals` is false). Conversion takes an `FxRate` for a currency pair
   (`"EUR/NOK 11.7352"`) and a rounding mode, and checks the pair.
6. A `Rate` is dimensionless, kept as an exact factor; the constructor says the unit:
   `Rate.percent("25")` is `Rate.factor("0.25")`. A `Price` is a unit price with a currency and up
   to 10 decimals (`"NOK 0.0035"`); prices add within a currency, never to Money, and become Money
   in one place, `price.times(quantity, mode)`. Wire fields say their unit: `taxRate` is a percent.
7. The object form, for systems that want integers: `{ currency, value, minor }`. `minor` is a JSON
   integer up to 2^53 − 1; past that `toObject()` throws `amount_too_large`, never rounds.

## API

- `Money.parse(s)`, `Money.tryParse(s)`, `Money.isMoney(s)`, `Money.of(currency, "499.5" | 49950n)`,
  `Money.fromMinor(currency, n)`, `Money.fromObject(o)`, `Money.zero(c)`, `Money.sum(list, c?)`
- `m.currency`, `m.minor` (bigint), `m.minorNumber` (throws past 2^53), `m.value`, `m.exponent`,
  `toString()`, `toJSON()`, `toObject()`, `format(locale, options?)`
- `add`, `subtract`, `negate`, `abs`, `isZero`, `isNegative`, `isPositive`, `compare`,
  `greaterThan`, `lessThan` (throw across currencies), `equals`, `sameCurrency`
- `multiply(rate | integer, mode)`, `divide(rate | integer, mode)`
- `allocate(ratios)` (largest remainder, ties to the earliest, the parts always sum to the whole),
  `split(n)`
- `sumByCurrency(list)`: one sum per currency, sorted by code
- `Rate.percent`, `Rate.factor`, `Rate.ratio(a, b)`, `multiply`, `divide`, `add`, `subtract`,
  `compare`, `toFixed(decimals, mode)`, `toFactor()`, `toPercent()`
- `Price.parse("NOK 0.0035")`, `Price.of`, `Price.fromMoney`, `Price.per(total, units)`, `add`,
  `subtract`, `scale(rate)`, `times(quantity, mode)`
- `FxRate.parse("EUR/NOK 11.7352")`, `FxRate.of`, `FxRate.cross(a, b)`, `invert()`;
  `convert(money, fxRate, mode)`
- `taxOf(net, rate, mode)` per line; `taxByRate(lines, mode)` per document: the taxable amount
  summed per rate, the tax rounded once per rate (EN 16931 style)
- `currencyExponent(code)`, `isCurrency(code)`, `CURRENCIES`, `CURRENCY_EXPONENTS`,
  `ISO_4217_VERSION`, `MONEY_PATTERN` (for JSON Schema)
- Rounding modes: `half-up` (`DEFAULT_ROUNDING`), `half-even`, `down`, `up`. Errors are
  `MoneyError` with a `code`: `invalid_money`, `unknown_currency`, `too_many_decimals`,
  `currency_mismatch`, `amount_too_large`, `invalid_rate`, `invalid_rounding`, `division_by_zero`,
  `invalid_ratios`, `invalid_decimal`.

## Develop

`bun run check` (Biome and `tsc`), `bun run test`, `bun run build` (ESM and `.d.ts` in `dist/`).
The package has no dependencies and imports nothing outside `src/`. Its `biome.json` says
`"root": false` while it lives in the Kennra monorepo; set it to `true` in a repository of its own.

The exponent table is generated from SIX's `list-one.xml`: update `src/currencies.ts` and
`ISO_4217_VERSION` together when a new list is published.

MIT licensed.
