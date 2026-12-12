import { INestApplication } from '@nestjs/common';
import { AuditActorType, LedgerEntryType } from '@prisma/client';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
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

    const settled = await Promise.allSettled(
      paymentIds.map((paymentId, index) =>
        walletService.placeHold({
          accountId: account.accountId,
          paymentId,
          idempotencyKey: `concurrent-hold-${index}`,
          amount: new Decimal('600.00'),
        }),
      ),
    );
    const results = settled
      .filter(
        (result): result is PromiseFulfilledResult<Awaited<ReturnType<WalletService['placeHold']>>> =>
          result.status === 'fulfilled',
      )
      .map((result) => result.value);
    const completed = results.filter((result) => result.ok);
    const insufficient = results.filter((result) => !result.ok);

    expect(completed).toHaveLength(1);
    expect(settled.filter((result) => result.status === 'rejected')).toHaveLength(0);
    expect(insufficient).toHaveLength(1);
    expect(insufficient[0]).toMatchObject({
      ok: false,
      code: 'INSUFFICIENT_FUNDS',
    });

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

  it('computes available and held balances from ledger entries (US-05 AC-1 and AC-4)', async () => {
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
      new Decimal('352.50'),
    );
    await walletService.placeHold({
      accountId: account.accountId,
      paymentId,
      idempotencyKey: 'balance-query-hold',
      amount: new Decimal('352.50'),
    });

    const balances = await walletService.getBalances(account.walletId);
    const ledgerEntries = await prisma.ledgerEntry.findMany({
      where: { walletId: account.walletId },
    });
    const expectedAvailable = ledgerEntries.reduce((total, entry) => {
      switch (entry.type) {
        case LedgerEntryType.TOP_UP:
        case LedgerEntryType.RELEASE:
        case LedgerEntryType.FEE_INCOME:
        case LedgerEntryType.COMMISSION:
          return total.plus(entry.amount);
        case LedgerEntryType.HOLD:
          return total.minus(entry.amount);
        case LedgerEntryType.FINAL_CHARGE:
          return total;
      }
    }, new Decimal('0.00'));
    const expectedHeld = ledgerEntries.reduce((total, entry) => {
      switch (entry.type) {
        case LedgerEntryType.HOLD:
          return total.plus(entry.amount);
        case LedgerEntryType.RELEASE:
        case LedgerEntryType.FINAL_CHARGE:
          return total.minus(entry.amount);
        case LedgerEntryType.TOP_UP:
        case LedgerEntryType.FEE_INCOME:
        case LedgerEntryType.COMMISSION:
          return total;
      }
    }, new Decimal('0.00'));

    expect(balances.availableBalance).toBeInstanceOf(Decimal);
    expect(balances.heldBalance).toBeInstanceOf(Decimal);
    expect(balances.availableBalance.toFixed(2)).toBe('647.50');
    expect(balances.heldBalance.toFixed(2)).toBe('352.50');
    expect(balances.availableBalance.toFixed(2)).toBe(expectedAvailable.toFixed(2));
    expect(balances.heldBalance.toFixed(2)).toBe(expectedHeld.toFixed(2));
  });

  it('credits the ledger and writes its audit record in the same transaction', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const entry = await walletService.credit(
      account.walletId,
      new Decimal('2.50'),
      LedgerEntryType.FEE_INCOME,
      'Test fee credit',
      { actorType: AuditActorType.ACCOUNT, actorId: account.accountId },
    );
    fixtures.ledgerEntryIds.add(entry.id);

    const audit = await prisma.auditRecord.findFirstOrThrow({
      where: {
        subjectType: 'wallet',
        subjectId: account.walletId,
        action: 'WALLET_CREDITED',
      },
    });
    fixtures.auditRecordIds.add(audit.id);

    expect(entry.walletId).toBe(account.walletId);
    expect(entry.type).toBe(LedgerEntryType.FEE_INCOME);
    expect(entry.amount.toFixed(2)).toBe('2.50');
    expect(audit.amount?.toFixed(2)).toBe('2.50');
    expect(audit.actorId).toBe(account.accountId);
  });

  it('rolls back both the ledger entry and audit record when the caller transaction fails', async () => {
    const account = await createTestAccount(prisma, fixtures);

    await expect(
      prisma.$transaction(async (transaction) => {
        await walletService.credit(
          account.walletId,
          new Decimal('2.50'),
          LedgerEntryType.FEE_INCOME,
          'Rolled back fee credit',
          { actorType: AuditActorType.ACCOUNT, actorId: account.accountId },
          transaction,
        );
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    await expect(
      prisma.ledgerEntry.count({
        where: {
          walletId: account.walletId,
          type: LedgerEntryType.FEE_INCOME,
        },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.auditRecord.count({
        where: {
          subjectType: 'wallet',
          subjectId: account.walletId,
          action: 'WALLET_CREDITED',
        },
      }),
    ).resolves.toBe(0);
  });

  it.each([new Decimal('0.00'), new Decimal('-1.00')])(
    'rejects a non-positive ledger credit amount (%s)',
    async (amount) => {
      const account = await createTestAccount(prisma, fixtures);

      await expect(
        walletService.credit(
          account.walletId,
          amount,
          LedgerEntryType.FEE_INCOME,
          'Invalid test credit',
          { actorType: AuditActorType.ACCOUNT, actorId: account.accountId },
        ),
      ).rejects.toMatchObject({ code: 'INVALID_LEDGER_AMOUNT' });
    },
  );
});
