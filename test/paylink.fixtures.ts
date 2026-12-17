import {
  AccountRole,
  BillerProtocol,
  FeeType,
  LedgerEntryType,
  PaymentState,
  Prisma,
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
  billerIds: Set<string>;
  billerServiceIds: Set<string>;
  inquiryIds: Set<string>;
  paymentIds: Set<string>;
  configurationSettingIds: Set<string>;
  auditRecordIds: Set<string>;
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
    billerIds: new Set<string>(),
    billerServiceIds: new Set<string>(),
    inquiryIds: new Set<string>(),
    paymentIds: new Set<string>(),
    configurationSettingIds: new Set<string>(),
    auditRecordIds: new Set<string>(),
  };
}

export async function createTestAccount(
  prisma: PrismaClient,
  scope: FixtureScope,
  role: AccountRole = AccountRole.CUSTOMER,
): Promise<TestAccountFixture> {
  const fixtureId = randomUUID();
  const createdAt = new Date();
  const account = await prisma.account.create({
    data: {
      name: `Test Account ${fixtureId}`,
      email: `test-${fixtureId}@paylink.test`,
      role,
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

export async function createTestPayment(
  prisma: PrismaClient,
  scope: FixtureScope,
  accountId: string,
  amount: Decimal | string,
  agentId?: string,
): Promise<string> {
  if (!scope.accountIds.has(accountId)) {
    throw new Error('Test payments must use an account created by this fixture scope');
  }

  const decimalAmount = new Decimal(amount);
  if (!decimalAmount.isFinite() || !decimalAmount.isPositive()) {
    throw new RangeError('Test payment amount must be a positive finite Decimal');
  }

  const biller = await prisma.biller.create({
    data: {
      name: `Test Biller ${randomUUID()}`,
      protocol: BillerProtocol.REST_JSON,
      active: true,
      supportsLiveInquiry: false,
      supportsStatusQuery: true,
      isAsynchronous: false,
    },
  });
  scope.billerIds.add(biller.id);

  const billerService = await prisma.billerService.create({
    data: {
      billerId: biller.id,
      name: `Test Service ${randomUUID()}`,
      requiredFields: {},
      minAmount: new Decimal('5.00'),
      maxAmount: new Decimal('10000.00'),
      feeType: FeeType.FIXED,
      active: true,
    },
  });
  scope.billerServiceIds.add(billerService.id);

  const payment = await prisma.payment.create({
    data: {
      reference: `test-${randomUUID()}`,
      customerId: accountId,
      payerId: accountId,
      agentId,
      billerServiceId: billerService.id,
      billInput: {},
      amount: decimalAmount,
      fee: new Decimal('0.00'),
      total: decimalAmount,
      state: PaymentState.INITIATED,
      createdAt: new Date(),
    },
  });
  scope.paymentIds.add(payment.id);
  return payment.id;
}

/** Atomically removes only this fixture scope's rows; demo seed data is untouched. */
export async function resetTestDatabase(
  prisma: PrismaClient,
  scope: FixtureScope,
): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    await deleteTestFixtureRows(transaction, scope);
  });

  scope.accountIds.clear();
  scope.walletIds.clear();
  scope.topUpIds.clear();
  scope.ledgerEntryIds.clear();
  scope.billerIds.clear();
  scope.billerServiceIds.clear();
  scope.inquiryIds.clear();
  scope.paymentIds.clear();
  scope.configurationSettingIds.clear();
  scope.auditRecordIds.clear();
}

async function deleteTestFixtureRows(
  prisma: Prisma.TransactionClient,
  scope: FixtureScope,
): Promise<void> {
  if (scope.auditRecordIds.size > 0) {
    await prisma.auditRecord.deleteMany({
      where: { id: { in: [...scope.auditRecordIds] } },
    });
  }

  if (scope.configurationSettingIds.size > 0) {
    await prisma.configurationSetting.deleteMany({
      where: { id: { in: [...scope.configurationSettingIds] } },
    });
  }

  if (scope.paymentIds.size > 0) {
    const paymentIds = [...scope.paymentIds];

    await prisma.idempotencyRecord.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.auditRecord.deleteMany({
      where: {
        subjectType: 'payment',
        subjectId: { in: paymentIds },
      },
    });

    await prisma.hold.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.ledgerEntry.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.paymentTransition.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.billerCallback.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.billerEvent.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.billerResponseLog.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    const notifications = await prisma.notification.findMany({
      where: { paymentId: { in: paymentIds } },
      select: { id: true },
    });
    if (notifications.length > 0) {
      await prisma.notificationAttempt.deleteMany({
        where: {
          notificationId: {
            in: notifications.map((notification) => notification.id),
          },
        },
      });
    }
    await prisma.notification.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.reconciliationDifference.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });

    await prisma.paymentTransition.deleteMany({
      where: { paymentId: { in: [...scope.paymentIds] } },
    });

    await prisma.payment.deleteMany({
      where: { id: { in: paymentIds } },
    });
  }

  if (scope.topUpIds.size > 0) {
    await prisma.auditRecord.deleteMany({
      where: {
        subjectType: 'top_up',
        subjectId: { in: [...scope.topUpIds] },
      },
    });
  }

  if (scope.walletIds.size > 0) {
    await prisma.auditRecord.deleteMany({
      where: {
        subjectType: 'wallet',
        subjectId: { in: [...scope.walletIds] },
      },
    });
  }

  if (scope.ledgerEntryIds.size > 0) {
    await prisma.ledgerEntry.deleteMany({
      where: { id: { in: [...scope.ledgerEntryIds] } },
    });
  }

  if (scope.walletIds.size > 0) {
    await prisma.ledgerEntry.deleteMany({
      where: { walletId: { in: [...scope.walletIds] } },
    });
    const topUps = await prisma.topUp.findMany({
      where: { walletId: { in: [...scope.walletIds] } },
      select: { id: true },
    });
    if (topUps.length > 0) {
      const topUpIds = topUps.map((topUp) => topUp.id);
      await prisma.auditRecord.deleteMany({
        where: {
          subjectType: 'top_up',
          subjectId: { in: topUpIds },
        },
      });
      await prisma.topUp.deleteMany({
        where: { id: { in: topUpIds } },
      });
    }
  }

  if (scope.inquiryIds.size > 0) {
    await prisma.inquiry.deleteMany({
      where: { id: { in: [...scope.inquiryIds] } },
    });
  }

  if (scope.billerServiceIds.size > 0) {
    await prisma.billerService.deleteMany({
      where: { id: { in: [...scope.billerServiceIds] } },
    });
  }

  if (scope.billerIds.size > 0) {
    await prisma.biller.deleteMany({
      where: { id: { in: [...scope.billerIds] } },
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
    await prisma.auditRecord.deleteMany({
      where: {
        OR: [
          { ownerAccountId: { in: [...scope.accountIds] } },
          { actorId: { in: [...scope.accountIds] } },
          {
            subjectType: 'account',
            subjectId: { in: [...scope.accountIds] },
          },
        ],
      },
    });
    await prisma.account.deleteMany({
      where: { id: { in: [...scope.accountIds] } },
    });
  }
}
