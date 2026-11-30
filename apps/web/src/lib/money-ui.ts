import { formatMoney, type CurrencyCode } from '@novabank/shared';

/**
 * Formats integer paise string/bigint strictly at the UI edge.
 */
export function formatPaise(
  amountPaise: string | bigint | number,
  currency: CurrencyCode = 'INR',
): string {
  const value = typeof amountPaise === 'bigint' ? amountPaise : BigInt(String(amountPaise));
  return formatMoney(value, currency);
}

/**
 * Parses a decimal INR string (e.g. "12500.50" or "500") strictly into integer paise
 * without using floating-point math. Returns null if invalid or <= 0.
 */
export function rupeesInputToPaise(input: string): bigint | null {
  const cleaned = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const [rupeePart, paisePart = ''] = cleaned.split('.');
  const rupees = BigInt(rupeePart || '0');
  const paise = BigInt(paisePart.padEnd(2, '0'));
  const total = rupees * 100n + paise;
  return total > 0n ? total : null;
}

export function paiseStringToRupeeInput(amountPaise: string | bigint): string {
  const val = typeof amountPaise === 'bigint' ? amountPaise : BigInt(amountPaise);
  const whole = val / 100n;
  const frac = val % 100n;
  return frac === 0n ? whole.toString() : `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export function maskAccountNumber(accountNumber: string): string {
  if (accountNumber.length <= 4) return accountNumber;
  return `•••• •••• ${accountNumber.slice(-4)}`;
}
