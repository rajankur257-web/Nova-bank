import { describe, expect, it } from 'vitest';
import { applyBasisPoints, formatMoney, paiseToDecimalString, roundHalfEven } from './money.js';

describe('money helpers', () => {
  it('rounds half to even accurately without floats', () => {
    expect(roundHalfEven(5n, 2n)).toBe(2n);
    expect(roundHalfEven(7n, 2n)).toBe(4n);
    expect(roundHalfEven(-5n, 2n)).toBe(-2n);
    expect(roundHalfEven(-7n, 2n)).toBe(-4n);
    expect(roundHalfEven(10n, 3n)).toBe(3n);
    expect(roundHalfEven(11n, 3n)).toBe(4n);
  });

  it('throws on zero denominator', () => {
    expect(() => roundHalfEven(10n, 0n)).toThrow(RangeError);
  });

  it('computes basis points with banker rounding', () => {
    expect(applyBasisPoints(10_000n, 250n)).toBe(250n);
    expect(applyBasisPoints(105n, 500n)).toBe(5n);
  });

  it('formats paise cleanly at UI edge', () => {
    expect(paiseToDecimalString(123456n)).toBe('1234.56');
    expect(paiseToDecimalString(-5n)).toBe('-0.05');
    expect(formatMoney(123456n, 'INR')).toContain('1,234.56');
  });
});
