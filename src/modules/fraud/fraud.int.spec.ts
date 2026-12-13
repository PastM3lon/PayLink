import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  AuditActorType,
  PaymentState,
  VerificationLevel,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { CONFIGURATION_KEYS, ConfigurationService } from '../configuration';
import {
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { lockPayerWallet, WalletService } from '../accounts-wallet';
import { FraudChain } from './index';
import { findPaymentReplay } from '../payment-processing';
import type { TestAccountFixture } from '../../../test/paylink.fixtures';

const TEST_NOW = new Date('2026-01-15T12:00:00.000Z');
const DAILY_LIMIT_SETTINGS = [
  [CONFIGURATION_KEYS.dailyLimits.basic, '5000.00'],
  [CONFIGURATION_KEYS.dailyLimits.verified, '30000.00'],
  [CONFIGURATION_KEYS.paymentAmount.min, '5.00'],
  [CONFIGURATION_KEYS.paymentAmount.max, '10000.00'],
  [CONFIGURATION_KEYS.velocity.maxPayments, '5'],
  [CONFIGURATION_KEYS.velocity.windowSeconds, '60'],
  [CONFIGURATION_KEYS.velocity.blockMinutes, '10'],
] as const;

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

describe('Fraud chain payment integration (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let walletService: WalletService;
  let fraudChain: FraudChain;
  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();

  jest.setTimeout(60_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    configuration = app.get(ConfigurationService);
    walletService = app.get(WalletService);
    fraudChain = app.get(FraudChain);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    savedSettings = new Map<string, SavedSetting | null>();
  });

  afterEach(async () => {
    for (const [key, value] of savedSettings) {
      if (value) {
        await prisma.configurationSetting.update({
          where: { key },
          data: value,
        });
      }
      configuration.invalidate(key);
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  async function setConfiguration(
    key: string,
    value: string,
    updatedBy: string,
  ): Promise<void> {
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true, updatedBy: true, updatedAt: true },
    });
    if (!savedSettings.has(key)) {
      savedSettings.set(key, existing);
    }

    if (existing) {
      await prisma.configurationSetting.update({
        where: { key },
        data: { value, updatedBy, updatedAt: new Date() },
      });
    } else {
      const created = await prisma.configurationSetting.create({
        data: { key, value, updatedBy, updatedAt: new Date() },
      });
      fixtures.configurationSettingIds.add(created.id);
    }
    configuration.invalidate(key);
  }

  async function configureForAccount(accountId: string): Promise<void> {
    for (const [key, value] of DAILY_LIMIT_SETTINGS) {
      await setConfiguration(key, value, accountId);
    }
  }

  async function createPayer(
    role: AccountRole = AccountRole.CUSTOMER,
    level: VerificationLevel = VerificationLevel.BASIC,
  ): Promise<TestAccountFixture> {
    const account = await createTestAccount(prisma, fixtures, role);
    await prisma.account.update({
      where: { id: account.accountId },
      data: { verificationLevel: level },
    });
    await configureForAccount(account.accountId);
    return account;
  }

  async function createPayment(
    customerId: string,
    payerId: string,
    amount: string,
    state: PaymentState,
    createdAt = TEST_NOW,
  ): Promise<string> {
    const billAmount = new Decimal(amount);
    const fee = new Decimal('2.50');
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      customerId,
      billAmount,
      payerId === customerId ? undefined : payerId,
    );
    await prisma.payment.update({
      where: { id: paymentId },
      data: {
        payerId,
        state,
        amount: billAmount,
        fee,
        total: billAmount.plus(fee),
        createdAt,
      },
    });
    return paymentId;
  }

  it('counts only eligible Cairo-day bill amounts and excludes fees and the current attempt', async () => {
    const payer = await createPayer();
    const historicalPayments: Array<[string, PaymentState]> = [
      ['2000.00', PaymentState.COMPLETED],
      ['600.00', PaymentState.FUNDS_HELD],
      ['400.00', PaymentState.SENT_TO_BILLER],
      ['1800.00', PaymentState.UNKNOWN],
      ['500.00', PaymentState.REJECTED],
      ['700.00', PaymentState.FAILED],
      ['123.00', PaymentState.INITIATED],
    ];
    const historicalAt = new Date(TEST_NOW.getTime() - 5 * 60_000);
    for (const [amount, state] of historicalPayments) {
      await createPayment(
        payer.accountId,
        payer.accountId,
        amount,
        state,
        historicalAt,
      );
    }
    const currentPayment = await createPayment(
      payer.accountId,
      payer.accountId,
      '200.00',
      PaymentState.INITIATED,
    );

    const result = await fraudChain.evaluate({
      payerAccountId: payer.accountId,
      billAmount: new Decimal('200.00'),
      now: TEST_NOW,
      excludePaymentId: currentPayment,
    });

    expect(result).toEqual({ passed: true, blockAccount: false });
  });

  it('serializes fraud evaluation and placeHold so concurrent daily-limit requests cannot both pass', async () => {
    const payer = await createPayer();
    await createTestLedgerEntry(
      prisma,
      fixtures,
      payer.walletId,
      new Decimal('1000.00'),
    );
    await createPayment(
      payer.accountId,
      payer.accountId,
      '4500.00',
      PaymentState.COMPLETED,
      new Date(TEST_NOW.getTime() - 30_000),
    );
    const paymentIds = await Promise.all([
      createPayment(
        payer.accountId,
        payer.accountId,
        '300.00',
        PaymentState.INITIATED,
      ),
      createPayment(
        payer.accountId,
        payer.accountId,
        '300.00',
        PaymentState.INITIATED,
      ),
    ]);

    const outcomes = await Promise.all(
      paymentIds.map((paymentId) =>
        prisma.$transaction(async (tx) => {
          await lockPayerWallet(payer.accountId, tx);
          const fraud = await fraudChain.evaluate(
            {
              payerAccountId: payer.accountId,
              billAmount: new Decimal('300.00'),
              now: TEST_NOW,
              excludePaymentId: paymentId,
            },
            tx,
          );
          if (!fraud.passed) {
            await tx.payment.update({
              where: { id: paymentId },
              data: {
                state: PaymentState.REJECTED,
                rejectionReason: fraud.reason,
              },
            });
            return fraud;
          }

          const hold = await walletService.placeHold(
            {
              accountId: payer.accountId,
              paymentId,
              idempotencyKey: `fraud-concurrency-${paymentId}`,
              amount: new Decimal('302.50'),
            },
            tx,
          );
          if (!hold.ok) {
            await tx.payment.update({
              where: { id: paymentId },
              data: {
                state: PaymentState.REJECTED,
                rejectionReason: 'insufficient funds',
              },
            });
            return { passed: false, reason: 'insufficient funds', blockAccount: false };
          }
          await tx.payment.update({
            where: { id: paymentId },
            data: { state: PaymentState.FUNDS_HELD },
          });
          return fraud;
        }),
      ),
    );

    expect(outcomes.filter((outcome) => outcome.passed)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.passed)).toHaveLength(1);
    await expect(
      prisma.payment.count({
        where: {
          id: { in: paymentIds },
          state: PaymentState.FUNDS_HELD,
        },
      }),
    ).resolves.toBe(1);
  });

  it('evaluates the agent payer level and daily total instead of the customer', async () => {
    const agent = await createPayer(AccountRole.AGENT, VerificationLevel.BASIC);
    const customer = await createPayer(AccountRole.CUSTOMER);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      agent.walletId,
      new Decimal('1000.00'),
    );
    await createPayment(
      customer.accountId,
      agent.accountId,
      '4800.00',
      PaymentState.COMPLETED,
    );
    const attemptId = await createPayment(
      customer.accountId,
      agent.accountId,
      '300.00',
      PaymentState.INITIATED,
    );

    const result = await prisma.$transaction(async (tx) => {
      await lockPayerWallet(agent.accountId, tx);
      const fraud = await fraudChain.evaluate(
        {
          payerAccountId: agent.accountId,
          billAmount: new Decimal('300.00'),
          now: TEST_NOW,
          excludePaymentId: attemptId,
        },
        tx,
      );
      if (!fraud.passed) {
        await tx.payment.update({
          where: { id: attemptId },
          data: {
            state: PaymentState.REJECTED,
            rejectionReason: fraud.reason,
          },
        });
      } else {
        await walletService.placeHold(
          {
            accountId: agent.accountId,
            paymentId: attemptId,
            idempotencyKey: `agent-daily-limit-${attemptId}`,
            amount: new Decimal('302.50'),
          },
          tx,
        );
      }
      return fraud;
    });

    expect(result).toEqual({
      passed: false,
      reason: 'daily limit exceeded',
      remainingAllowance: new Decimal('200.00'),
      blockAccount: false,
    });
    await expect(
      prisma.hold.count({ where: { paymentId: attemptId } }),
    ).resolves.toBe(0);
  });

  it('commits a velocity rejection, account block, and system audit together', async () => {
    const payer = await createPayer();
    const previousAttempts = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createPayment(
          payer.accountId,
          payer.accountId,
          '5.00',
          index < 3 ? PaymentState.COMPLETED : PaymentState.REJECTED,
          new Date(TEST_NOW.getTime() - 30_000),
        ),
      ),
    );
    const attemptId = await createPayment(
      payer.accountId,
      payer.accountId,
      '5.00',
      PaymentState.INITIATED,
    );

    const result = await prisma.$transaction(async (tx) => {
      const fraud = await fraudChain.evaluate(
        {
          payerAccountId: payer.accountId,
          billAmount: new Decimal('5.00'),
          now: TEST_NOW,
          excludePaymentId: attemptId,
        },
        tx,
      );
      if (!fraud.passed) {
        await tx.payment.update({
          where: { id: attemptId },
          data: {
            state: PaymentState.REJECTED,
            rejectionReason: fraud.reason,
          },
        });
      }
      return fraud;
    });

    expect(result).toEqual({
      passed: false,
      reason: 'too many payment attempts',
      blockAccount: true,
    });
    const [account, rejectedAttempt, audit] = await Promise.all([
      prisma.account.findUniqueOrThrow({ where: { id: payer.accountId } }),
      prisma.payment.findUniqueOrThrow({ where: { id: attemptId } }),
      prisma.auditRecord.findFirstOrThrow({
        where: {
          subjectType: 'account',
          subjectId: payer.accountId,
          action: 'ACCOUNT_TEMPORARILY_BLOCKED',
        },
      }),
    ]);
    expect(account.blockedUntil).toEqual(
      new Date(TEST_NOW.getTime() + 10 * 60_000),
    );
    expect(rejectedAttempt.state).toBe(PaymentState.REJECTED);
    expect(audit.actorType).toBe(AuditActorType.SYSTEM);
    expect(previousAttempts).toHaveLength(5);

    const nextAttempt = await createPayment(
      payer.accountId,
      payer.accountId,
      '5.00',
      PaymentState.INITIATED,
    );
    await expect(
      fraudChain.evaluate({
        payerAccountId: payer.accountId,
        billAmount: new Decimal('5.00'),
        now: TEST_NOW,
        excludePaymentId: nextAttempt,
      }),
    ).resolves.toMatchObject({
      passed: false,
      reason: 'account temporarily blocked',
    });
  });

  it('looks up the idempotency key before a replay can create another payment row', async () => {
    const customer = await createPayer();
    const originalPaymentId = await createPayment(
      customer.accountId,
      customer.accountId,
      '5.00',
      PaymentState.INITIATED,
    );
    const idempotencyKey = 'same-payment-replay-key';
    await prisma.idempotencyRecord.create({
      data: {
        customerId: customer.accountId,
        idempotencyKey,
        requestFingerprint: 'same-request',
        paymentId: originalPaymentId,
        createdAt: TEST_NOW,
      },
    });
    const originalPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: originalPaymentId },
    });
    const createdBeforeReplay = await prisma.payment.count({
      where: { customerId: customer.accountId },
    });

    const replay = await prisma.$transaction(async (tx) => {
      const existing = await findPaymentReplay(
        tx,
        customer.accountId,
        idempotencyKey,
      );
      if (existing) {
        return existing;
      }
      return tx.payment.create({
        data: {
          reference: `unexpected-${randomUUID()}`,
          customerId: originalPayment.customerId,
          payerId: originalPayment.payerId,
          agentId: originalPayment.agentId,
          billerServiceId: originalPayment.billerServiceId,
          billInput: originalPayment.billInput,
          amount: originalPayment.amount,
          fee: originalPayment.fee,
          total: originalPayment.total,
          state: PaymentState.INITIATED,
          createdAt: TEST_NOW,
        },
      });
    });

    expect(replay.id).toBe(originalPaymentId);
    await expect(
      prisma.payment.count({ where: { customerId: customer.accountId } }),
    ).resolves.toBe(createdBeforeReplay);
  });
});
