import type { CurrencyCode } from './constants.js';

export interface Money {
  amountPaise: bigint;
  currency: CurrencyCode;
}

/**
 * Pure BigInt division with round-half-to-even (banker's rounding).
 * Never uses floating-point arithmetic.
 */
export function roundHalfEven(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new RangeError('Denominator cannot be zero');
  }

  const sign = numerator < 0n !== denominator < 0n ? -1n : 1n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;

  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const twiceRemainder = remainder * 2n;

  if (twiceRemainder > absDen) {
    return sign * (quotient + 1n);
  }
  if (twiceRemainder < absDen) {
    return sign * quotient;
  }

  // Exact tie (.5): round toward the even quotient.
  const rounded = quotient % 2n === 0n ? quotient : quotient + 1n;
  return sign * rounded;
}

/**
 * Computes percentage/bps of an integer paise amount using round-half-even.
 */
export function applyBasisPoints(amountPaise: bigint, bps: bigint): bigint {
  return roundHalfEven(amountPaise * bps, 10_000n);
}

/**
 * Converts integer paise to a canonical decimal string (e.g., 12345n -> "123.45").
 */
export function paiseToDecimalString(amountPaise: bigint): string {
  const isNegative = amountPaise < 0n;
  const abs = isNegative ? -amountPaise : amountPaise;
  const rupees = abs / 100n;
  const paise = (abs % 100n).toString().padStart(2, '0');
  return `${isNegative ? '-' : ''}${rupees.toString()}.${paise}`;
}

/**
 * Formats integer minor units (paise) for UI display using Intl.NumberFormat.
 * Intended strictly for UI edge rendering.
 */
export function formatMoney(amountPaise: bigint, currency: CurrencyCode = 'INR'): string {
  const decimal = paiseToDecimalString(amountPaise);
  const formatter = new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  // Node 20+ and modern browsers accept decimal numeric strings in Intl.NumberFormat.format.
  return formatter.format(decimal as unknown as number);
}
