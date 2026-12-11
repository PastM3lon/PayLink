import {
  AccountRole,
  LedgerEntryType,
  TopUpMethod,
  VerificationLevel,
} from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';

export interface FixtureScope {
  accountIds: Set<string>;
  walletIds: Set<string>;
  topUpIds: Set<string>;
  ledgerEntryIds: Set<string>;
}

export interface TestAccountFixture {
  accountId: string;
  walletId: string;
}

export function createFixtureScope(): FixtureScope {
  return {
    accountIds: new Set<string>(),
    walletIds: new Set<string>(),
    topUpIds: new Set<string>(),
    ledgerEntryIds: new Set<string>(),
  };
}

export async function createTestAccount(
  prisma: PrismaClient,
  scope: FixtureScope,
): Promise<TestAccountFixture> {
  const fixtureId = randomUUID();
  const createdAt = new Date();
  const account = await prisma.account.create({
    data: {
      name: `Test Account ${fixtureId}`,
      email: `test-${fixtureId}@paylink.test`,
      role: AccountRole.CUSTOMER,
      verificationLevel: VerificationLevel.BASIC,
      createdAt,
      wallet: {
        create: { createdAt },
      },
    },
    include: { wallet: true },
  });

  scope.accountIds.add(account.id);

  if (!account.wallet) {
    throw new Error('Test account was created without its wallet');
  }

  scope.walletIds.add(account.wallet.id);
  return {
    accountId: account.id,
    walletId: account.wallet.id,
  };
}

export async function createTestLedgerEntry(
  prisma: PrismaClient,
  scope: FixtureScope,
  walletId: string,
  amount: Decimal | string,
): Promise<string> {
  if (!scope.walletIds.has(walletId)) {
    throw new Error('Test ledger entries must use a wallet created by this fixture scope');
  }

  const decimalAmount = new Decimal(amount);
  if (!decimalAmount.isFinite() || !decimalAmount.isPositive()) {
    throw new RangeError('Test top-up amount must be a positive finite Decimal');
  }

  const createdAt = new Date();
  const topUp = await prisma.topUp.create({
    data: {
      walletId,
      amount: decimalAmount,
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: `test-fixture-${randomUUID()}`,
      requestFingerprint: randomUUID(),
      createdAt,
      ledgerEntry: {
        create: {
          walletId,
          type: LedgerEntryType.TOP_UP,
          amount: decimalAmount,
          reason: 'Test fixture top-up',
          createdAt,
        },
      },
    },
    include: { ledgerEntry: true },
  });

  scope.topUpIds.add(topUp.id);
  if (!topUp.ledgerEntry) {
    throw new Error('Test top-up was created without its ledger entry');
  }

  scope.ledgerEntryIds.add(topUp.ledgerEntry.id);
  return topUp.ledgerEntry.id;
}

export async function cleanupTestFixtures(
  prisma: PrismaClient,
  scope: FixtureScope,
): Promise<void> {
  if (scope.ledgerEntryIds.size > 0) {
    await prisma.ledgerEntry.deleteMany({
      where: { id: { in: [...scope.ledgerEntryIds] } },
    });
  }

  if (scope.topUpIds.size > 0) {
    await prisma.topUp.deleteMany({
      where: { id: { in: [...scope.topUpIds] } },
    });
  }

  if (scope.walletIds.size > 0) {
    await prisma.wallet.deleteMany({
      where: { id: { in: [...scope.walletIds] } },
    });
  }

  if (scope.accountIds.size > 0) {
    await prisma.account.deleteMany({
      where: { id: { in: [...scope.accountIds] } },
    });
  }

  scope.accountIds.clear();
  scope.walletIds.clear();
  scope.topUpIds.clear();
  scope.ledgerEntryIds.clear();
}
