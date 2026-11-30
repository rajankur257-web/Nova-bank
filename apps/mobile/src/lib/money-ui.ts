import { formatMoney, type CurrencyCode } from '@novabank/shared';

/**
 * Formats integer paise string/bigint strictly at the mobile UI edge.
 */
export function formatPaise(
  amountPaise: string | bigint | number,
  currency: CurrencyCode = 'INR',
): string {
  const value = typeof amountPaise === 'bigint' ? amountPaise : BigInt(String(amountPaise));
  return formatMoney(value, currency);
}

/**
 * Parses an INR string (e.g. "500" or "1250.50") strictly into integer paise
 * without floating-point arithmetic.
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

export function maskAccountNumber(accountNumber: string): string {
  if (accountNumber.length <= 4) return accountNumber;
  return `•••• •••• ${accountNumber.slice(-4)}`;
}
