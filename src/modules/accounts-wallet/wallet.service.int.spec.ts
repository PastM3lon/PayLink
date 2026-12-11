import { INestApplication } from '@nestjs/common';
import { LedgerEntryType } from '@prisma/client';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { DomainError } from '../../shared/domain-error';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
} from '../../test-utils/paylink.fixtures';
import { PrismaService } from '../../prisma/prisma.service';
import { WalletService } from './wallet.service';

describe('WalletService MySQL integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let walletService: WalletService;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    walletService = app.get(WalletService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('allows only one concurrent hold against the available ledger balance', async () => {
    const account = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('1000.00'),
    );
    const paymentIds = await Promise.all([
      createTestPayment(prisma, fixtures, account.accountId, new Decimal('600.00')),
      createTestPayment(prisma, fixtures, account.accountId, new Decimal('600.00')),
    ]);

    const results = await Promise.allSettled(
      paymentIds.map((paymentId, index) =>
        walletService.placeHold({
          accountId: account.accountId,
          paymentId,
          idempotencyKey: `concurrent-hold-${index}`,
          amount: new Decimal('600.00'),
        }),
      ),
    );
    const completed = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );

    expect(completed).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(DomainError);
    expect(rejected[0].reason.code).toBe('INSUFFICIENT_FUNDS');

    const holds = await prisma.hold.findMany({
      where: { paymentId: { in: paymentIds } },
    });
    const holdEntries = await prisma.ledgerEntry.findMany({
      where: {
        paymentId: { in: paymentIds },
        type: LedgerEntryType.HOLD,
      },
    });
    const audits = await prisma.auditRecord.findMany({
      where: {
        subjectType: 'payment',
        subjectId: { in: paymentIds },
      },
    });
    const balance = await walletService.getBalance(account.accountId);

    expect(holds).toHaveLength(1);
    expect(holdEntries).toHaveLength(1);
    expect(audits).toHaveLength(1);
    expect(balance.ledgerBalance.toFixed(2)).toBe('1000.00');
    expect(balance.heldAmount.toFixed(2)).toBe('600.00');
    expect(balance.availableBalance.toFixed(2)).toBe('400.00');
  });

  it('returns the original hold on a retry without duplicating audit or ledger rows', async () => {
    const account = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('1000.00'),
    );
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      account.accountId,
      new Decimal('600.00'),
    );
    const input = {
      accountId: account.accountId,
      paymentId,
      idempotencyKey: 'hold-retry-key',
      amount: new Decimal('600.00'),
    };

    const first = await walletService.placeHold(input);
    const retry = await walletService.placeHold(input);

    expect(retry).toEqual(first);
    await expect(
      prisma.hold.count({ where: { paymentId } }),
    ).resolves.toBe(1);
    await expect(
      prisma.ledgerEntry.count({
        where: { paymentId, type: LedgerEntryType.HOLD },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'payment', subjectId: paymentId },
      }),
    ).resolves.toBe(1);
  });
});
