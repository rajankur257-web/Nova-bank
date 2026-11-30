import { describe, expect, it } from 'vitest';
import { formatPaise, maskAccountNumber, rupeesInputToPaise } from './money-ui';

describe('money-ui helpers', () => {
  it('converts INR decimal strings to exact BigInt paise without floats', () => {
    expect(rupeesInputToPaise('500')).toBe(50_000n);
    expect(rupeesInputToPaise('12500.50')).toBe(1_250_050n);
    expect(rupeesInputToPaise('0.05')).toBe(5n);
    expect(rupeesInputToPaise('0')).toBeNull();
    expect(rupeesInputToPaise('12.345')).toBeNull();
    expect(rupeesInputToPaise('-10')).toBeNull();
  });

  it('formats paise at UI edge with INR symbol and masks account numbers', () => {
    expect(formatPaise('5000000', 'INR')).toContain('50,000.00');
    expect(maskAccountNumber('400010000019')).toBe('•••• •••• 0019');
  });
});
