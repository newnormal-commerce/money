import { describe, expect, test } from 'bun:test';
import {
  CURRENCIES,
  CURRENCY_EXPONENTS,
  convert,
  currencyExponent,
  DEFAULT_ROUNDING,
  FxRate,
  ISO_4217_VERSION,
  isCurrency,
  Money,
  MoneyError,
  Price,
  Rate,
  type RoundingMode,
  sumByCurrency,
  taxByRate,
  taxOf,
} from '../src/index.ts';

const m = (s: string) => Money.parse(s);
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as MoneyError).code;
  }
  return 'no error';
};

describe('the exponent table', () => {
  test('is versioned and covers every exponent', () => {
    expect(ISO_4217_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Set(Object.values(CURRENCY_EXPONENTS))).toEqual(new Set([0, 2, 3, 4]));
    expect(CURRENCIES.length).toBeGreaterThan(150);
  });

  test.each([
    ...[
      'JPY',
      'KRW',
      'ISK',
      'CLP',
      'VND',
      'PYG',
      'UGX',
      'XAF',
      'XOF',
      'XPF',
      'RWF',
      'GNF',
      'KMF',
      'BIF',
      'DJF',
      'VUV',
    ].map((c) => [c, 0] as const),
    ...['BHD', 'JOD', 'KWD', 'OMR', 'TND', 'IQD', 'LYD'].map((c) => [c, 3] as const),
    ['CLF', 4],
    ['UYW', 4],
    ['NOK', 2],
    ['EUR', 2],
    ['USD', 2],
  ] as const)('%s has %i decimals', (c, e) => {
    expect(currencyExponent(c)).toBe(e);
  });

  test('unknown, lower case and non-money codes are not currencies', () => {
    for (const c of ['XXX', 'XAU', 'nok', 'NOKK', 'ABC', '', 'BGN']) expect(isCurrency(c)).toBe(false);
    expect(code(() => currencyExponent('ABC'))).toBe('unknown_currency');
  });
});

describe('parse and print', () => {
  test.each([
    ['NOK 499.00', 'NOK 499.00', 49900n],
    ['NOK 499', 'NOK 499.00', 49900n],
    ['NOK 499.5', 'NOK 499.50', 49950n],
    ['ISK 4990', 'ISK 4990', 4990n],
    ['JPY 1200', 'JPY 1200', 1200n],
    ['KWD 1.25', 'KWD 1.250', 1250n],
    ['KWD 1.250', 'KWD 1.250', 1250n],
    ['CLF 0.0001', 'CLF 0.0001', 1n],
    ['UYW 12', 'UYW 12.0000', 120000n],
    ['NOK -3.81', 'NOK -3.81', -381n],
    ['NOK 0', 'NOK 0.00', 0n],
    ['NOK -0', 'NOK 0.00', 0n],
    ['NOK 0.05', 'NOK 0.05', 5n],
    ['NOK -0.05', 'NOK -0.05', -5n],
  ])('%s → %s', (input, out, minor) => {
    const x = m(input);
    expect(x.toString()).toBe(out);
    expect(x.minor).toBe(minor);
    expect(JSON.stringify({ x })).toBe(`{"x":"${out}"}`);
  });

  test('more decimals than the currency has is an error, never rounded', () => {
    expect(code(() => m('NOK 499.001'))).toBe('too_many_decimals');
    expect(code(() => m('NOK 4.999'))).toBe('too_many_decimals');
    expect(code(() => m('JPY 1200.5'))).toBe('too_many_decimals');
    expect(code(() => m('ISK 4990.01'))).toBe('too_many_decimals');
  });

  test('extra decimals that are all zero are accepted', () => {
    expect(m('ISK 4990.00').toString()).toBe('ISK 4990');
    expect(m('NOK 4.990').toString()).toBe('NOK 4.99');
    expect(m('JPY 1200.0').toString()).toBe('JPY 1200');
    expect(m('NOK -3.8100000').toString()).toBe('NOK -3.81');
    expect(code(() => m('KWD 1.2501'))).toBe('too_many_decimals');
  });

  test('separators, signs and odd shapes are rejected', () => {
    for (const s of [
      'NOK 180 000',
      'NOK 1,250.50',
      'NOK 1.250,50',
      'NOK 1,5',
      'NOK +5',
      'NOK - 5',
      '-NOK 5',
      'NOK 5-',
      'NOK .5',
      'NOK 5.',
      'NOK 05',
      'NOK 1e3',
      'nok 5',
      'NOK5',
      'NOK  5',
      ' NOK 5',
      'NOK 5 ',
      '5 NOK',
      'kr 5',
      '',
    ])
      expect(code(() => m(s))).toBe('invalid_money');
    expect(code(() => m('ABC 5'))).toBe('unknown_currency');
    expect(code(() => Money.parse(5 as unknown as string))).toBe('invalid_money');
    expect(Money.tryParse('NOK 1,5')).toBeNull();
    expect(Money.isMoney('NOK 1.5')).toBe(true);
  });

  test('of, fromMinor and fromObject', () => {
    expect(Money.of('NOK', '499').toString()).toBe('NOK 499.00');
    expect(Money.of('NOK', 49900n).toString()).toBe('NOK 499.00');
    expect(Money.fromMinor('JPY', 1200).toString()).toBe('JPY 1200');
    expect(code(() => Money.fromMinor('NOK', 1.5))).toBe('amount_too_large');
    expect(code(() => Money.of('NOK', 499 as unknown as string))).toBe('invalid_decimal');
    expect(Money.fromObject({ currency: 'NOK', value: '499.00', minor: 49900 }).toString()).toBe(
      'NOK 499.00',
    );
    expect(Money.fromObject({ currency: 'KWD', minor: 1250 }).toString()).toBe('KWD 1.250');
    expect(code(() => Money.fromObject({ currency: 'NOK', value: '499.00', minor: 4990 }))).toBe(
      'invalid_money',
    );
    expect(code(() => Money.fromObject({ currency: 'NOK' }))).toBe('invalid_money');
  });

  test('the object form', () => {
    expect(m('NOK 499').toObject()).toEqual({ currency: 'NOK', value: '499.00', minor: 49900 });
    expect(m('JPY 1200').toObject()).toEqual({ currency: 'JPY', value: '1200', minor: 1200 });
    expect(m('NOK -3.81').toObject()).toEqual({ currency: 'NOK', value: '-3.81', minor: -381 });
  });

  test('values beyond 2^53 stay exact as bigint', () => {
    const big = m('NOK 123456789012345678901234.56');
    expect(big.minor).toBe(12345678901234567890123456n);
    expect(big.add(m('NOK 0.01')).toString()).toBe('NOK 123456789012345678901234.57');
    expect(code(() => big.minorNumber)).toBe('amount_too_large');
    expect(code(() => big.toObject())).toBe('amount_too_large');
    expect(m('NOK 90071992547409.91').minorNumber).toBe(Number.MAX_SAFE_INTEGER);
    expect(code(() => m('NOK 90071992547409.92').minorNumber)).toBe('amount_too_large');
  });
});

describe('same-currency maths', () => {
  test('add, subtract, negate, abs', () => {
    expect(m('NOK 0.10').add(m('NOK 0.20')).toString()).toBe('NOK 0.30');
    expect(m('NOK 1').subtract(m('NOK 4.81')).toString()).toBe('NOK -3.81');
    expect(m('NOK 3.81').negate().toString()).toBe('NOK -3.81');
    expect(m('NOK 0').negate().toString()).toBe('NOK 0.00');
    expect(m('NOK -3.81').abs().toString()).toBe('NOK 3.81');
    expect(m('NOK 0').isZero()).toBe(true);
    expect(m('NOK -1').isNegative()).toBe(true);
    expect(m('NOK 1').isPositive()).toBe(true);
  });

  test('never across currencies', () => {
    expect(code(() => m('NOK 1').add(m('SEK 1')))).toBe('currency_mismatch');
    expect(code(() => m('NOK 1').subtract(m('SEK 1')))).toBe('currency_mismatch');
    expect(code(() => m('NOK 1').compare(m('SEK 1')))).toBe('currency_mismatch');
    expect(m('EUR 1').equals(m('NOK 1'))).toBe(false);
    expect(m('NOK 1').sameCurrency(m('SEK 1'))).toBe(false);
  });

  test('compare and equals', () => {
    expect(m('NOK 1').compare(m('NOK 2'))).toBe(-1);
    expect(m('NOK 2').compare(m('NOK 1'))).toBe(1);
    expect(m('NOK 1').equals(m('NOK 1.00'))).toBe(true);
    expect(m('NOK 2').greaterThan(m('NOK 1'))).toBe(true);
    expect(m('NOK -2').lessThan(m('NOK -1'))).toBe(true);
  });

  test('sum and sumByCurrency', () => {
    expect(Money.sum([m('NOK 1'), m('NOK 2.5')]).toString()).toBe('NOK 3.50');
    expect(Money.sum([], 'JPY').toString()).toBe('JPY 0');
    expect(code(() => Money.sum([]))).toBe('invalid_money');
    expect(code(() => Money.sum([m('NOK 1'), m('SEK 1')]))).toBe('currency_mismatch');
    expect(sumByCurrency([m('SEK 1'), m('NOK 2'), null, m('NOK 3'), m('JPY 5')]).map(String)).toEqual([
      'JPY 5',
      'NOK 5.00',
      'SEK 1.00',
    ]);
  });
});

describe('rounding', () => {
  const cases: [string, string, Record<'half-up' | 'half-even' | 'down' | 'up', string>][] = [
    ['NOK 0.05', '0.5', { 'half-up': 'NOK 0.03', 'half-even': 'NOK 0.02', down: 'NOK 0.02', up: 'NOK 0.03' }],
    ['NOK 0.07', '0.5', { 'half-up': 'NOK 0.04', 'half-even': 'NOK 0.04', down: 'NOK 0.03', up: 'NOK 0.04' }],
    [
      'NOK -0.05',
      '0.5',
      { 'half-up': 'NOK -0.03', 'half-even': 'NOK -0.02', down: 'NOK -0.02', up: 'NOK -0.03' },
    ],
    [
      'NOK 1.00',
      '0.333',
      { 'half-up': 'NOK 0.33', 'half-even': 'NOK 0.33', down: 'NOK 0.33', up: 'NOK 0.34' },
    ],
    [
      'NOK 1.00',
      '0.335',
      { 'half-up': 'NOK 0.34', 'half-even': 'NOK 0.34', down: 'NOK 0.33', up: 'NOK 0.34' },
    ],
    [
      'NOK 1.00',
      '0.345',
      { 'half-up': 'NOK 0.35', 'half-even': 'NOK 0.34', down: 'NOK 0.34', up: 'NOK 0.35' },
    ],
    ['JPY 25', '0.1', { 'half-up': 'JPY 3', 'half-even': 'JPY 2', down: 'JPY 2', up: 'JPY 3' }],
    [
      'KWD 1.000',
      '0.0005',
      { 'half-up': 'KWD 0.001', 'half-even': 'KWD 0.000', down: 'KWD 0.000', up: 'KWD 0.001' },
    ],
  ];
  for (const [amount, factor, want] of cases)
    for (const [mode, out] of Object.entries(want))
      test(`${amount} × ${factor} ${mode} = ${out}`, () => {
        expect(
          m(amount)
            .multiply(Rate.factor(factor), mode as 'half-up')
            .toString(),
        ).toBe(out);
      });

  test('the default is half-up', () => {
    expect(DEFAULT_ROUNDING).toBe('half-up');
  });

  test('the mode is required and named', () => {
    expect(code(() => m('NOK 1').multiply(Rate.factor('0.5'), undefined as unknown as 'half-up'))).toBe(
      'invalid_rounding',
    );
    expect(code(() => m('NOK 1').multiply(Rate.factor('0.5'), 'nearest' as 'half-up'))).toBe(
      'invalid_rounding',
    );
  });

  test('floats and bare strings are refused as factors', () => {
    expect(code(() => m('NOK 1').multiply(0.5, 'half-up'))).toBe('invalid_decimal');
    expect(code(() => m('NOK 1').multiply('0.5' as unknown as Rate, 'half-up'))).toBe('invalid_rate');
    expect(m('NOK 1').multiply(3, 'half-up').toString()).toBe('NOK 3.00');
  });

  test('divide rounds once', () => {
    expect(m('NOK 100').divide(3, 'half-up').toString()).toBe('NOK 33.33');
    expect(m('NOK 100').divide(3, 'up').toString()).toBe('NOK 33.34');
    expect(m('NOK 1').divide(Rate.factor('0.3'), 'half-up').toString()).toBe('NOK 3.33');
    expect(code(() => m('NOK 1').divide(0, 'half-up'))).toBe('division_by_zero');
  });

  test('intermediate maths is exact: (1/3) × 3 is 1', () => {
    const third = Rate.ratio(1, 3);
    expect(
      m('NOK 100')
        .multiply(third.multiply(Rate.factor(3)), 'down')
        .toString(),
    ).toBe('NOK 100.00');
  });
});

describe('no float drift', () => {
  test('where you round decides the result: once at the end, or once per result', () => {
    const vat = Rate.percent('25');
    const a = m('NOK 0.10');
    const b = m('NOK 0.10');
    // Each result rounded to øre, then added: 0.025 → 0.03, twice.
    expect(a.multiply(vat, 'half-up').add(b.multiply(vat, 'half-up')).toString()).toBe('NOK 0.06');
    // Same rate: add first, round once.
    expect(a.add(b).multiply(vat, 'half-up').toString()).toBe('NOK 0.05');
    // Kept exact as Price, rounded once where it becomes Money.
    const exact = Price.fromMoney(a).scale(vat);
    expect(exact.toString()).toBe('NOK 0.025');
    expect(exact.add(Price.fromMoney(b).scale(vat)).times(1, 'half-up').toString()).toBe('NOK 0.05');

    // A rate with no decimal form: 1/3 of NOK 10, twice.
    const third = Rate.ratio(1, 3);
    const t = Price.fromMoney(m('NOK 10')).scale(third);
    expect(t.add(t).times(1, 'half-up').toString()).toBe('NOK 6.67');
    expect(
      m('NOK 10').multiply(third, 'half-up').add(m('NOK 10').multiply(third, 'half-up')).toString(),
    ).toBe('NOK 6.66');
  });

  test('a rate with no exact decimal form does not survive its string', () => {
    const third = Rate.ratio(1, 3);
    const reparsed = Rate.factor(third.toString());
    expect(third.toString()).toBe('0.3333333333');
    expect(reparsed.equals(third)).toBe(false);
    expect(reparsed.multiply(Rate.factor(3)).toFactor()).toBe('0.9999999999');
    // An exact rate does.
    expect(Rate.factor(Rate.percent('12.5').toString()).equals(Rate.percent('12.5'))).toBe(true);

    // An inverted rate in memory is exact; its string is rounded to 10 decimals.
    const eurNok = FxRate.parse('EUR/NOK 11.7352');
    const nokEur = eurNok.invert();
    const nokEurFromString = FxRate.parse(nokEur.toString());
    expect(nokEur.toString()).toBe('NOK/EUR 0.085213716');
    expect(nokEurFromString.rate.equals(nokEur.rate)).toBe(false);
    const big = m('NOK 117352000000');
    expect(convert(big, eurNok, 'half-up').toString()).toBe('EUR 10000000000.00');
    expect(convert(big, nokEur, 'half-up').toString()).toBe('EUR 10000000000.00');
    expect(convert(big, nokEurFromString, 'half-up').toString()).toBe('EUR 10000000000.03');
  });

  test('a float turned into a string is still refused', () => {
    expect(String(0.1 + 0.2)).toBe('0.30000000000000004');
    expect(code(() => Money.of('EUR', String(0.1 + 0.2)))).toBe('too_many_decimals');
    expect(code(() => Money.parse(`EUR ${0.1 + 0.2}`))).toBe('too_many_decimals');
    expect(code(() => Rate.factor(String(0.1 + 0.2)))).toBe('too_many_decimals');
    expect(code(() => Price.of('EUR', String(0.1 + 0.2)))).toBe('too_many_decimals');
    // Floats print in exponent form at the extremes; that is not a decimal either.
    expect(code(() => Rate.factor(String(1e-7)))).toBe('invalid_decimal');
    expect(code(() => Money.of('EUR', String(1e21)))).toBe('invalid_decimal');
  });
});

describe('FxRate and convert', () => {
  test('rounds once to the target currency', () => {
    const c = (amount: string, fx: string, mode: RoundingMode = DEFAULT_ROUNDING) =>
      convert(m(amount), FxRate.parse(fx), mode).toString();
    expect(c('EUR 10', 'EUR/NOK 11.7352')).toBe('NOK 117.35');
    expect(c('EUR 10', 'EUR/JPY 163.255')).toBe('JPY 1633');
    expect(c('JPY 1200', 'JPY/NOK 0.0712')).toBe('NOK 85.44');
    expect(c('USD 1', 'USD/KWD 0.30705', 'half-even')).toBe('KWD 0.307');
    // The other way through the same pair divides.
    expect(c('NOK 117.35', 'EUR/NOK 11.7352')).toBe('EUR 10.00');
  });

  test('checks the pair', () => {
    expect(code(() => convert(m('SEK 1'), FxRate.parse('EUR/NOK 11.7352'), 'half-up'))).toBe(
      'currency_mismatch',
    );
  });

  test('a cross rate stays exact', () => {
    const nokSek = FxRate.cross(FxRate.parse('EUR/NOK 11.75'), FxRate.parse('EUR/SEK 11.12'));
    expect(nokSek.base).toBe('NOK');
    expect(nokSek.quote).toBe('SEK');
    expect(convert(m('NOK 1175'), nokSek, 'half-up').toString()).toBe('SEK 1112.00');
    expect(code(() => FxRate.cross(FxRate.parse('EUR/NOK 1'), FxRate.parse('USD/SEK 1')))).toBe(
      'currency_mismatch',
    );
  });

  test('parse, print, invert', () => {
    expect(FxRate.parse('EUR/NOK 11.7352000').toString()).toBe('EUR/NOK 11.7352');
    expect(FxRate.parse('EUR/NOK 4').invert().toString()).toBe('NOK/EUR 0.25');
    expect(JSON.stringify(FxRate.of('EUR', 'NOK', '11.7352'))).toBe('"EUR/NOK 11.7352"');
    for (const bad of ['EUR/NOK 0', 'EUR/NOK -1', 'EURNOK 1', 'EUR/NOK 1,5', 'EUR/NOK 0.00000000001'])
      expect(code(() => FxRate.parse(bad))).not.toBe('no error');
    expect(code(() => FxRate.parse('EUR/ABC 1'))).toBe('unknown_currency');
  });
});

describe('allocate', () => {
  test('NOK 100 / 3 = 33.34 + 33.33 + 33.33', () => {
    expect(m('NOK 100').allocate([1, 1, 1]).map(String)).toEqual(['NOK 33.34', 'NOK 33.33', 'NOK 33.33']);
    expect(m('NOK 100').split(3).map(String)).toEqual(['NOK 33.34', 'NOK 33.33', 'NOK 33.33']);
  });

  test('largest remainder, ties to the earliest', () => {
    // 0.05 by 3:7 → 0.015 / 0.035 → 1 + 3, one left, remainders .5 and .5: earliest wins.
    expect(m('NOK 0.05').allocate([3, 7]).map(String)).toEqual(['NOK 0.02', 'NOK 0.03']);
    // 1.00 by 1:1:4 → 16.67, 16.67, 66.66: remainders .666, .666, .666.
    expect(m('NOK 1').allocate([1, 1, 4]).map(String)).toEqual(['NOK 0.17', 'NOK 0.17', 'NOK 0.66']);
    expect(m('JPY 10').allocate(['0.5', '0.25', '0.25']).map(String)).toEqual(['JPY 5', 'JPY 3', 'JPY 2']);
  });

  test('negatives and zero ratios', () => {
    expect(m('NOK -100').allocate([1, 1, 1]).map(String)).toEqual(['NOK -33.34', 'NOK -33.33', 'NOK -33.33']);
    expect(m('NOK 10').allocate([0, 1]).map(String)).toEqual(['NOK 0.00', 'NOK 10.00']);
    expect(code(() => m('NOK 10').allocate([0, 0]))).toBe('invalid_ratios');
    expect(code(() => m('NOK 10').allocate([-1, 2]))).toBe('invalid_ratios');
    expect(code(() => m('NOK 10').allocate([]))).toBe('invalid_ratios');
  });

  test('property: the parts always sum exactly to the input', () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const currencies = ['NOK', 'JPY', 'KWD', 'CLF'];
    for (let i = 0; i < 2000; i++) {
      const cur = currencies[rnd(currencies.length)]!;
      const minor = BigInt(rnd(10_000_000)) * (rnd(2) ? 1n : -1n) * (rnd(5) === 0 ? 10n ** 15n : 1n);
      const amount = Money.of(cur, minor);
      const ratios = Array.from({ length: 1 + rnd(9) }, () =>
        rnd(3) ? String(rnd(1000)) : `${rnd(100)}.${rnd(1000)}`,
      );
      if (ratios.every((r) => Rate.factor(r).isZero())) ratios.push('1');
      const parts = amount.allocate(ratios);
      expect(parts.length).toBe(ratios.length);
      expect(Money.sum(parts, cur).minor).toBe(amount.minor);
      // Each part is within one minor unit of its exact share.
      const total = ratios.reduce((a, r) => a.add(Rate.factor(r)), Rate.factor(0));
      parts.forEach((p, k) => {
        const exact = Rate.factor(amount.minor).multiply(Rate.factor(ratios[k]!)).divide(total);
        const diff = Rate.factor(p.minor).subtract(exact);
        expect(diff.compare(Rate.factor(1))).toBeLessThan(0);
        expect(diff.compare(Rate.factor(-1))).toBeGreaterThan(0);
      });
    }
  });
});

describe('Rate', () => {
  test('the constructor says the unit', () => {
    expect(Rate.percent('25').equals(Rate.factor('0.25'))).toBe(true);
    expect(Rate.percent('12.5').toFactor()).toBe('0.125');
    expect(Rate.factor('0.15').toPercent()).toBe('15');
    expect(Rate.factor('25').toFactor()).toBe('25');
    expect(JSON.stringify(Rate.percent('25'))).toBe('"0.25"');
  });

  test('up to 10 decimals with a sign', () => {
    expect(Rate.factor('-1.5').toFactor()).toBe('-1.5');
    expect(Rate.factor('11.0446000').toFactor()).toBe('11.0446');
    expect(Rate.factor('0.0000000001').toFactor()).toBe('0.0000000001');
    expect(code(() => Rate.factor('0.00000000001'))).toBe('too_many_decimals');
    expect(code(() => Rate.factor('1,5'))).toBe('invalid_decimal');
    expect(code(() => Rate.factor('+1'))).toBe('invalid_decimal');
    expect(code(() => Rate.factor(0.1))).toBe('invalid_decimal');
  });

  test('exact fractions; printing rounds only for display', () => {
    const third = Rate.ratio(1, 3);
    expect(third.toFactor()).toBe('0.3333333333');
    expect(third.isExact()).toBe(false);
    expect(third.multiply(Rate.factor(3)).toFactor()).toBe('1');
    expect(third.toFixed(4, 'up')).toBe('0.3334');
    expect(Rate.factor('0.1').add(Rate.factor('0.2')).equals(Rate.factor('0.3'))).toBe(true);
    expect(Rate.factor('2').compare(Rate.factor('10'))).toBe(-1);
    expect(code(() => Rate.factor(1).divide(Rate.factor(0)))).toBe('division_by_zero');
  });
});

describe('Price', () => {
  test('more precision than the currency, rounded once', () => {
    const p = Price.parse('NOK 0.0035');
    expect(p.toString()).toBe('NOK 0.0035');
    expect(p.times(1000, 'half-up').toString()).toBe('NOK 3.50');
    expect(p.times(1, 'half-up').toString()).toBe('NOK 0.00');
    expect(p.times(1, 'up').toString()).toBe('NOK 0.01');
    expect(p.times('1234.5', 'half-even').toString()).toBe('NOK 4.32');
    expect(p.times('1.5', 'up').toString()).toBe('NOK 0.01');
    expect(Price.parse('NOK 499').toString()).toBe('NOK 499.00');
    expect(Price.parse('JPY 0.5').times(3, 'half-up').toString()).toBe('JPY 2');
    expect(Price.fromMoney(m('KWD 1.25')).toString()).toBe('KWD 1.250');
    expect(code(() => Price.parse('NOK 0.00000000001'))).toBe('too_many_decimals');
    expect(code(() => Price.parse('ABC 1'))).toBe('unknown_currency');
    expect(code(() => p.times(1.5, 'half-up'))).toBe('invalid_decimal');
  });

  test('prices add within one currency, never to money', () => {
    expect(Price.parse('NOK 0.0035').add(Price.parse('NOK 0.0015')).toString()).toBe('NOK 0.005');
    expect(code(() => Price.parse('NOK 1').add(Price.parse('SEK 1')))).toBe('currency_mismatch');
  });

  test('proration: a monthly price for 10 of 30 days', () => {
    expect(Price.per(m('NOK 499'), 30).times(10, 'half-up').toString()).toBe('NOK 166.33');
  });
});

describe('tax', () => {
  test('taxOf per line', () => {
    expect(taxOf(m('NOK 499'), Rate.percent('25'), 'half-up').toString()).toBe('NOK 124.75');
    expect(taxOf(m('NOK 0.10'), Rate.percent('15'), 'half-up').toString()).toBe('NOK 0.02');
  });

  test('taxByRate sums per rate and rounds once per rate', () => {
    const lines = [
      { net: m('NOK 0.10'), rate: Rate.percent('15') },
      { net: m('NOK 0.10'), rate: Rate.percent('15') },
      { net: m('NOK 0.10'), rate: Rate.percent('15') },
      { net: m('NOK 100'), rate: Rate.percent('25') },
    ];
    const t = taxByRate(lines, 'half-up');
    // Per line: 0.02 × 3 = 0.06; per rate: 0.30 × 15 % = 0.045 → 0.05.
    expect(t.lines.map((l) => [l.rate.toPercent(), String(l.taxable), String(l.tax)])).toEqual([
      ['15', 'NOK 0.30', 'NOK 0.05'],
      ['25', 'NOK 100.00', 'NOK 25.00'],
    ]);
    expect(String(t.net)).toBe('NOK 100.30');
    expect(String(t.tax)).toBe('NOK 25.05');
    expect(String(t.gross)).toBe('NOK 125.35');
    expect(
      code(() =>
        taxByRate(
          [
            { net: m('NOK 1'), rate: Rate.percent('25') },
            { net: m('SEK 1'), rate: Rate.percent('25') },
          ],
          'half-up',
        ),
      ),
    ).toBe('currency_mismatch');
    expect(String(taxByRate([], 'half-up', 'NOK').gross)).toBe('NOK 0.00');
  });
});

describe('format', () => {
  test('uses the currency decimals', () => {
    const f = (s: string, locale: string) => m(s).format(locale).replace(/\s/g, ' ');
    expect(f('NOK 499', 'en-GB')).toBe('NOK 499.00');
    expect(f('JPY 1200', 'en-US')).toBe('¥1,200');
    expect(f('KWD 1.25', 'en-GB')).toBe('KWD 1.250');
    expect(f('NOK 180000', 'nb-NO')).toBe('180 000,00 kr');
    expect(f('NOK 123456789012345678.90', 'en-GB')).toBe('NOK 123,456,789,012,345,678.90');
  });
});

test('errors are MoneyError', () => {
  expect(() => m('x')).toThrow(MoneyError);
});
