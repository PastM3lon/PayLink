import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { AppModule } from '../app.module';
import { PrismaService } from './prisma.service';
import { WalletService } from '../modules/accounts-wallet/wallet.service';
import { LedgerEntryType } from '@prisma/client';
import { DomainError } from '../shared/domain-error';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
} from '../test-utils/paylink.fixtures';

describe('MySQL connection smoke test', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('connects to MySQL and executes a query', async () => {
    const result =
      await prisma.$queryRaw<Array<{ connected: bigint }>>`SELECT 1 AS connected`;

    expect(result).toEqual([{ connected: 1n }]);
  });

  it('creates isolated account, wallet, and Decimal ledger fixtures', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const ledgerEntryId = await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('12.34'),
    );
    const ledgerEntry = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: ledgerEntryId },
    });

    expect(ledgerEntry.walletId).toBe(account.walletId);
    expect(ledgerEntry.amount.toFixed(2)).toBe('12.34');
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
    const walletService = app?.get(WalletService);
    if (!walletService) {
      throw new Error('WalletService was not registered in the application');
    }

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

    const completed = results.filter(
      (result) => result.status === 'fulfilled',
    );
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
});
