import { createHash } from 'node:crypto';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { config as loadDotenv } from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client';

loadDotenv({ path: path.resolve(__dirname, '../../.env') });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required to run the NovaBank seed');
}

const adapter = new PrismaPg({ connectionString: databaseUrl });
const prisma = new PrismaClient({ adapter });

function computeAuditHash(input: {
  actorUserId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  payload: Record<string, unknown>;
  prevHash: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        payload: input.payload,
        prevHash: input.prevHash,
      }),
    )
    .digest('hex');
}

async function main() {
  const existingSystemAccount = await prisma.account.findUnique({
    where: { systemKey: 'cash_in' },
  });
  if (existingSystemAccount) {
    console.log('Seed already applied; skipping duplicate initialization.');
    return;
  }

  const demoPasswordHash = await argon2.hash('NovaBankDemo!2026', {
    type: argon2.argon2id,
  });
  const adminPasswordHash = await argon2.hash('NovaBankAdmin!2026', {
    type: argon2.argon2id,
  });

  await prisma.$transaction(
    async (tx) => {
      const cashIn = await tx.account.create({
        data: {
          isSystem: true,
          systemKey: 'cash_in',
          type: 'system_cash_in',
          status: 'active',
          accountNumber: 'SYS-CASH-IN',
          currency: 'INR',
          balancePaise: 0n,
        },
      });

      await tx.account.createMany({
        data: [
          {
            isSystem: true,
            systemKey: 'cash_out',
            type: 'system_cash_out',
            status: 'active',
            accountNumber: 'SYS-CASH-OUT',
            currency: 'INR',
            balancePaise: 0n,
          },
          {
            isSystem: true,
            systemKey: 'fees',
            type: 'system_fees',
            status: 'active',
            accountNumber: 'SYS-FEES',
            currency: 'INR',
            balancePaise: 0n,
          },
          {
            isSystem: true,
            systemKey: 'suspense',
            type: 'system_suspense',
            status: 'active',
            accountNumber: 'SYS-SUSPENSE',
            currency: 'INR',
            balancePaise: 0n,
          },
        ],
      });

      const admin = await tx.user.create({
        data: {
          email: 'admin@novabank.test',
          passwordHash: adminPasswordHash,
          fullName: 'NovaBank Operations Admin',
          role: 'admin',
          kycStatus: 'approved',
        },
      });

      const demoCustomers = [
        {
          email: 'aarav@novabank.test',
          fullName: 'Aarav Sharma',
          kycStatus: 'approved' as const,
          accountNumber: '400010000019',
          openingBalancePaise: 5_000_000n,
        },
        {
          email: 'diya@novabank.test',
          fullName: 'Diya Patel',
          kycStatus: 'approved' as const,
          accountNumber: '400010000027',
          openingBalancePaise: 2_500_000n,
        },
        {
          email: 'rohan@novabank.test',
          fullName: 'Rohan Verma',
          kycStatus: 'pending' as const,
          accountNumber: '400010000035',
          openingBalancePaise: 1_000_000n,
        },
      ];

      let totalSeededPaise = 0n;

      for (const customer of demoCustomers) {
        const user = await tx.user.create({
          data: {
            email: customer.email,
            passwordHash: demoPasswordHash,
            fullName: customer.fullName,
            role: 'customer',
            kycStatus: customer.kycStatus,
          },
        });

        const account = await tx.account.create({
          data: {
            userId: user.id,
            isSystem: false,
            type: 'savings',
            status: 'active',
            accountNumber: customer.accountNumber,
            currency: 'INR',
            balancePaise: customer.openingBalancePaise,
          },
        });

        await tx.ledgerJournal.create({
          data: {
            reference: `seed_open_${customer.accountNumber}`,
            description: `Opening simulated deposit for ${customer.fullName}`,
            entries: {
              create: [
                {
                  accountId: cashIn.id,
                  direction: 'debit',
                  amountPaise: customer.openingBalancePaise,
                  currency: 'INR',
                },
                {
                  accountId: account.id,
                  direction: 'credit',
                  amountPaise: customer.openingBalancePaise,
                  currency: 'INR',
                },
              ],
            },
          },
        });

        totalSeededPaise += customer.openingBalancePaise;
      }

      await tx.account.update({
        where: { id: cashIn.id },
        data: {
          balancePaise: -totalSeededPaise,
        },
      });

      const genesisPayload = {
        seededCustomers: demoCustomers.length,
        totalSeededPaise: totalSeededPaise.toString(),
      };
      await tx.auditLog.create({
        data: {
          actorUserId: admin.id,
          actorRole: 'admin',
          action: 'system.seed_initialized',
          entityType: 'system',
          entityId: 'novabank-seed-v1',
          payload: genesisPayload,
          prevHash: 'GENESIS',
          entryHash: computeAuditHash({
            actorUserId: admin.id,
            actorRole: 'admin',
            action: 'system.seed_initialized',
            entityType: 'system',
            entityId: 'novabank-seed-v1',
            payload: genesisPayload,
            prevHash: 'GENESIS',
          }),
        },
      });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  console.log('Seeded 4 system accounts, 1 admin, 3 demo customers, and balanced ledger journals.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
