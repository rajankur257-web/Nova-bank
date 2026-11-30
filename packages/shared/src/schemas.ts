import { z } from 'zod';
import { SUPPORTED_CURRENCIES } from './constants.js';

export const currencySchema = z.enum(SUPPORTED_CURRENCIES);

/**
 * Validates positive integer paise passed as string or bigint or safe integer.
 */
export const positivePaiseSchema = z
  .union([z.bigint(), z.number().int(), z.string().regex(/^\d+$/)])
  .transform((val) => BigInt(val))
  .refine((val) => val > 0n, { message: 'Amount must be greater than zero paise' });

export const moneySchema = z.object({
  amountPaise: positivePaiseSchema,
  currency: currencySchema.default('INR'),
});

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, 'Idempotency-Key must be at least 8 characters')
  .max(128, 'Idempotency-Key must be at most 128 characters');
