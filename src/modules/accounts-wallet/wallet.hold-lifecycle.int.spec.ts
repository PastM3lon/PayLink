import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  HoldStatus,
  LedgerEntryType,
  PaymentState,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CONFIGURATION_KEYS } from '../configuration';
import { ConfigurationService } from '../configuration/configuration.service';
import {
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { WalletService } from './wallet.service';

describe('Wallet hold lifecycle (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let walletService: WalletService;
  let configuration: ConfigurationService;
  let fixtures = createFixtureScope();
  let originalFeeIncomeSetting:
    | { value: string; updatedBy: string }
    | null = null;
  let feeIncomeSettingCaptured = false;

  jest.setTimeout(60_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    walletService = app.get(WalletService);
    configuration = app.get(ConfigurationService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    originalFeeIncomeSetting = null;
    feeIncomeSettingCaptured = false;
  });

  afterEach(async () => {
    if (feeIncomeSettingCaptured && originalFeeIncomeSetting) {
      await prisma.configurationSetting.update({
        where: { key: CONFIGURATION_KEYS.system.feeIncomeAccountId },
        data: originalFeeIncomeSetting,
      });
    }
    if (feeIncomeSettingCaptured) {
      configuration.invalidate(CONFIGURATION_KEYS.system.feeIncomeAccountId);
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  async function createHeldPayment(
    total = new Decimal('352.50'),
    agentId?: string,
  ): Promise<{ accountId: string; walletId: string; holdId: string; paymentId: string }> {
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
      total,
      agentId,
    );
    const fee = total.greaterThanOrEqualTo('2.50')
      ? new Decimal('2.50')
      : new Decimal('0.00');
    await prisma.payment.update({
      where: { id: paymentId },
      data: { amount: total.minus(fee), fee, total },
    });
    const result = await walletService.placeHold({
      accountId: account.accountId,
      paymentId,
      idempotencyKey: `lifecycle-${paymentId}`,
      amount: total,
    });
    if (!result.ok) {
      throw new Error('Test payment should have sufficient funds');
    }

    return { ...account, holdId: result.holdId, paymentId };
  }

  async function getPlatformAdminWalletId(): Promise<string> {
    const decoyAdmin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    await prisma.account.update({
      where: { id: decoyAdmin.accountId },
      data: { createdAt: new Date('2000-01-01T00:00:00.000Z') },
    });
    const configuredAdmin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    const key = CONFIGURATION_KEYS.system.feeIncomeAccountId;
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true, updatedBy: true },
    });
    if (!feeIncomeSettingCaptured) {
      originalFeeIncomeSetting = existing;
      feeIncomeSettingCaptured = true;
    }

    if (existing) {
      await prisma.configurationSetting.update({
        where: { key },
        data: {
          value: configuredAdmin.accountId,
          updatedBy: decoyAdmin.accountId,
        },
      });
    } else {
      const setting = await prisma.configurationSetting.create({
        data: {
          key,
          value: configuredAdmin.accountId,
          updatedBy: decoyAdmin.accountId,
          updatedAt: new Date(),
        },
      });
      fixtures.configurationSettingIds.add(setting.id);
    }
    configuration.invalidate(key);
    return configuredAdmin.walletId;
  }

  it('places the full payment total and reports US-12 AC-1 Decimal balances', async () => {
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
    const result = await walletService.placeHold({
      accountId: account.accountId,
      paymentId,
      idempotencyKey: 'us12-ac1',
      amount: new Decimal('352.50'),
    });
    const balances = await walletService.getBalances(account.walletId);

    expect(result.ok).toBe(true);
    expect(balances.availableBalance).toBeInstanceOf(Decimal);
    expect(balances.heldBalance).toBeInstanceOf(Decimal);
    expect(balances.availableBalance.toFixed(2)).toBe('647.50');
    expect(balances.heldBalance.toFixed(2)).toBe('352.50');
  });

  it('accepts a caller transaction and returns an insufficient-funds result instead of throwing', async () => {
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
      idempotencyKey: 'external-hold-transaction',
      amount: new Decimal('600.00'),
    };

    await expect(
      prisma.$transaction(async (transaction) => {
        const result = await walletService.placeHold(input, transaction);
        expect(result).toMatchObject({ ok: true });
        throw new Error('rollback caller transaction');
      }),
    ).rejects.toThrow('rollback caller transaction');

    const balances = await walletService.getBalances(account.walletId);
    expect(balances.availableBalance.toFixed(2)).toBe('1000.00');
    expect(balances.heldBalance.toFixed(2)).toBe('0.00');
    await expect(prisma.hold.count({ where: { paymentId } })).resolves.toBe(0);

    const overdrawnPaymentId = await createTestPayment(
      prisma,
      fixtures,
      account.accountId,
      new Decimal('1200.00'),
    );
    const insufficient = await walletService.placeHold({
      accountId: account.accountId,
      paymentId: overdrawnPaymentId,
      idempotencyKey: 'insufficient-hold-result',
      amount: new Decimal('1200.00'),
    });

    expect(insufficient).toEqual({
      ok: false,
      code: 'INSUFFICIENT_FUNDS',
      availableBalance: new Decimal('1000.00'),
      requestedAmount: new Decimal('1200.00'),
    });
    await expect(
      prisma.hold.count({ where: { paymentId: overdrawnPaymentId } }),
    ).resolves.toBe(0);
  });

  it('confirms a hold once, preserves payer available balance, and records fee income', async () => {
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
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        amount: new Decimal('350.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('352.50'),
      },
    });
    const holdResult = await walletService.placeHold({
      accountId: account.accountId,
      paymentId,
      idempotencyKey: 'confirm-hold',
      amount: new Decimal('352.50'),
    });
    if (!holdResult.ok) {
      throw new Error('Test payment should have sufficient funds');
    }
    await prisma.payment.update({
      where: { id: paymentId },
      data: { state: PaymentState.SENT_TO_BILLER },
    });
    const feeWalletId = await getPlatformAdminWalletId();

    const confirmed = await walletService.confirmHold(holdResult.holdId, {
      fee: new Decimal('2.50'),
    });
    const repeated = await walletService.confirmHold(holdResult.holdId, {
      fee: new Decimal('2.50'),
    });

    expect(confirmed).toEqual({ confirmed: true });
    expect(repeated).toEqual({ confirmed: false });
    await expect(
      prisma.hold.findUniqueOrThrow({ where: { id: holdResult.holdId } }),
    ).resolves.toMatchObject({ status: HoldStatus.CHARGED });
    const payerBalances = await walletService.getBalances(account.walletId);
    expect(payerBalances.availableBalance.toFixed(2)).toBe('647.50');
    expect(payerBalances.heldBalance.toFixed(2)).toBe('0.00');

    const paymentEntries = await prisma.ledgerEntry.findMany({
      where: { paymentId },
    });
    const feeEntries = await prisma.ledgerEntry.findMany({
      where: {
        paymentId,
        walletId: feeWalletId,
        type: LedgerEntryType.FEE_INCOME,
      },
    });
    const audits = await prisma.auditRecord.findMany({
      where: { subjectType: 'payment', subjectId: paymentId },
    });
    fixtures.ledgerEntryIds = new Set([
      ...fixtures.ledgerEntryIds,
      ...paymentEntries.map((entry) => entry.id),
    ]);

    expect(paymentEntries.filter((entry) => entry.type === LedgerEntryType.FINAL_CHARGE))
      .toHaveLength(1);
    expect(feeEntries).toHaveLength(1);
    expect(feeEntries[0].amount.toFixed(2)).toBe('2.50');
    expect(feeEntries[0].walletId).toBe(feeWalletId);
    expect(audits).toHaveLength(3);
  });

  it('credits optional commission to the agent wallet in the same confirmation', async () => {
    const agent = await createTestAccount(prisma, fixtures, AccountRole.AGENT);
    const held = await createHeldPayment(new Decimal('352.50'), agent.accountId);
    await getPlatformAdminWalletId();

    await prisma.payment.update({
      where: { id: held.paymentId },
      data: {
        amount: new Decimal('350.00'),
        fee: new Decimal('2.50'),
        total: new Decimal('352.50'),
      },
    });
    await walletService.confirmHold(held.holdId, {
      fee: new Decimal('2.50'),
      commission: new Decimal('1.00'),
    });

    const commission = await prisma.ledgerEntry.findFirstOrThrow({
      where: {
        paymentId: held.paymentId,
        walletId: agent.walletId,
        type: LedgerEntryType.COMMISSION,
      },
    });
    expect(commission.amount.toFixed(2)).toBe('1.00');
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'payment', subjectId: held.paymentId },
      }),
    ).resolves.toBe(4);
  });

  it('rolls back confirmation state, ledger entries, and audits with a caller transaction', async () => {
    const held = await createHeldPayment();
    const feeWalletId = await getPlatformAdminWalletId();

    await expect(
      prisma.$transaction(async (transaction) => {
        await walletService.confirmHold(
          held.holdId,
          { fee: new Decimal('2.50') },
          transaction,
        );
        throw new Error('rollback confirmation');
      }),
    ).rejects.toThrow('rollback confirmation');

    await expect(
      prisma.hold.findUniqueOrThrow({ where: { id: held.holdId } }),
    ).resolves.toMatchObject({ status: HoldStatus.ACTIVE });
    await expect(
      prisma.ledgerEntry.count({
        where: { paymentId: held.paymentId, type: LedgerEntryType.FINAL_CHARGE },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.ledgerEntry.count({
        where: { paymentId: held.paymentId, walletId: feeWalletId },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'payment', subjectId: held.paymentId },
      }),
    ).resolves.toBe(1);
  });

  it('releases a hold once and returns the full amount to available balance', async () => {
    const held = await createHeldPayment();

    const released = await walletService.releaseHold(held.holdId);
    const repeated = await walletService.releaseHold(held.holdId);
    const balances = await walletService.getBalances(held.walletId);

    expect(released).toEqual({ released: true });
    expect(repeated).toEqual({ released: false });
    expect(balances.availableBalance.toFixed(2)).toBe('1000.00');
    expect(balances.heldBalance.toFixed(2)).toBe('0.00');
    await expect(
      prisma.ledgerEntry.count({
        where: {
          paymentId: held.paymentId,
          type: LedgerEntryType.RELEASE,
        },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'payment', subjectId: held.paymentId },
      }),
    ).resolves.toBe(2);
  });

  it('rolls back release ledger and audit writes with a caller transaction', async () => {
    const held = await createHeldPayment();

    await expect(
      prisma.$transaction(async (transaction) => {
        await walletService.releaseHold(held.holdId, transaction);
        throw new Error('rollback release');
      }),
    ).rejects.toThrow('rollback release');

    await expect(
      prisma.hold.findUniqueOrThrow({ where: { id: held.holdId } }),
    ).resolves.toMatchObject({ status: HoldStatus.ACTIVE });
    await expect(
      prisma.ledgerEntry.count({
        where: { paymentId: held.paymentId, type: LedgerEntryType.RELEASE },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'payment', subjectId: held.paymentId },
      }),
    ).resolves.toBe(1);
  });

  it('returns null for a rejected payment that has no hold', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      account.accountId,
      new Decimal('352.50'),
    );
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        state: PaymentState.REJECTED,
        rejectionReason: 'Rejected by fraud checks',
      },
    });

    await expect(
      walletService.getHoldByPaymentId(paymentId),
    ).resolves.toBeNull();
    await expect(
      prisma.ledgerEntry.count({ where: { paymentId } }),
    ).resolves.toBe(0);
  });
});
