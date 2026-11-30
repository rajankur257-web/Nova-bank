import { randomInt } from 'node:crypto';

/**
 * Computes Luhn check digit for a numeric digit string.
 */
export function computeLuhnCheckDigit(digits: string): string {
  if (!/^\d+$/.test(digits)) {
    throw new Error('Account number base must contain only digits');
  }

  let sum = 0;
  let shouldDouble = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits.charAt(i));
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return String(checkDigit);
}

/**
 * Generates a 12-digit NovaBank account number with a Luhn check digit.
 */
export function generateAccountNumber(): string {
  const prefix = '40';
  const body = String(randomInt(0, 1_000_000_000)).padStart(9, '0');
  const base = `${prefix}${body}`;
  return `${base}${computeLuhnCheckDigit(base)}`;
}

/**
 * Verifies a 12-digit numeric account number using Luhn check digit.
 */
export function isValidAccountNumber(accountNumber: string): boolean {
  if (!/^\d{12}$/.test(accountNumber)) {
    return false;
  }
  const base = accountNumber.slice(0, -1);
  const check = accountNumber.slice(-1);
  return computeLuhnCheckDigit(base) === check;
}
