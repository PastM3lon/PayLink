import { PaymentState, VerificationLevel } from '@prisma/client';
import Decimal from 'decimal.js';
import type { ConfigurationService } from '../../configuration/configuration.service';
import type { Tx } from '../../accounts-wallet';
import { AuditLog } from '../../audit';
import type { FraudContext } from '../fraud.types';
import { cairoDayBounds } from '../../../shared/time';
import { AmountRangeRule } from './amount-range.rule';
import { BlockedAccountRule } from './blocked-account.rule';
import { DailyLimitRule } from './daily-limit.rule';
import { VelocityRule } from './velocity.rule';

const now = new Date('2026-01-15T12:00:00.000Z');

function context(
  billAmount: string,
  overrides: Partial<FraudContext> = {},
): FraudContext {
  return {
    payerAccountId: 'payer-id',
    billAmount: new Decimal(billAmount),
    now,
    ...overrides,
  };
}

function transaction(value: object): Tx {
  return value as unknown as Tx;
}

describe('BlockedAccountRule', () => {
  it('rejects a manually blocked account with the manual-block reason', async () => {
    const tx = transaction({
      account: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ blocked: true, blockedUntil: null }),
      },
    });

    await expect(
      new BlockedAccountRule().evaluate(context('5.00'), tx),
    ).resolves.toEqual({
      passed: false,
      reason: 'account blocked',
      blockAccount: false,
    });
  });

  it('rejects an active temporary block but allows one expiring at now', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({
        blocked: false,
        blockedUntil: new Date(now.getTime() + 1),
      })
      .mockResolvedValueOnce({ blocked: false, blockedUntil: now });
    const rule = new BlockedAccountRule();

    await expect(
      rule.evaluate(context('5.00'), transaction({ account: { findUnique } })),
    ).resolves.toMatchObject({
      passed: false,
      reason: 'account temporarily blocked',
    });
    await expect(
      rule.evaluate(context('5.00'), transaction({ account: { findUnique } })),
    ).resolves.toEqual({ passed: true, blockAccount: false });
  });
});

describe('AmountRangeRule', () => {
  function createRule(): AmountRangeRule {
    return new AmountRangeRule({
      getAmountRange: jest.fn().mockResolvedValue({
        min: new Decimal('5.00'),
        max: new Decimal('10000.00'),
      }),
    } as unknown as ConfigurationService);
  }

  it.each(['4.99', '10000.01'])(
    'rejects amount %s outside the configured range',
    async (amount) => {
      await expect(
        createRule().evaluate(context(amount), transaction({})),
      ).resolves.toEqual({
        passed: false,
        reason: 'Amount outside the allowed payment range.',
        blockAccount: false,
      });
    },
  );

  it.each(['5.00', '10000.00'])(
    'accepts inclusive boundary amount %s',
    async (amount) => {
      await expect(
        createRule().evaluate(context(amount), transaction({})),
      ).resolves.toEqual({ passed: true, blockAccount: false });
    },
  );
});

describe('DailyLimitRule', () => {
  it('returns the remaining Decimal allowance when the payer limit is exceeded', async () => {
    const tx = transaction({
      account: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ verificationLevel: VerificationLevel.BASIC }),
      },
      payment: {
        aggregate: jest
          .fn()
          .mockResolvedValue({ _sum: { amount: new Decimal('4800.00') } }),
      },
    });
    const configuration = {
      getDailyLimit: jest.fn().mockResolvedValue(new Decimal('5000.00')),
    } as unknown as ConfigurationService;

    await expect(
      new DailyLimitRule(configuration).evaluate(context('300.00'), tx),
    ).resolves.toEqual({
      passed: false,
      reason: 'daily limit exceeded',
      remainingAllowance: new Decimal('200.00'),
      blockAccount: false,
    });
  });

  it('allows the exact daily limit and queries totals for the payer', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue({ verificationLevel: VerificationLevel.VERIFIED });
    const aggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amount: new Decimal('29800.00') } });
    const tx = transaction({
      account: { findUnique },
      payment: { aggregate },
    });
    const configuration = {
      getDailyLimit: jest.fn().mockResolvedValue(new Decimal('30000.00')),
    } as unknown as ConfigurationService;

    await expect(
      new DailyLimitRule(configuration).evaluate(
        context('200.00', {
          payerAccountId: 'agent-id',
          excludePaymentId: 'current-payment',
        }),
        tx,
      ),
    ).resolves.toEqual({ passed: true, blockAccount: false });

    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'agent-id' } }),
    );
    const { startUtc, endUtc } = cairoDayBounds(now);
    expect(aggregate).toHaveBeenCalledWith({
      where: {
        payerId: 'agent-id',
        createdAt: { gte: startUtc, lte: endUtc },
        state: {
          in: [
            PaymentState.COMPLETED,
            PaymentState.FUNDS_HELD,
            PaymentState.SENT_TO_BILLER,
            PaymentState.UNKNOWN,
          ],
        },
        id: { not: 'current-payment' },
      },
      _sum: { amount: true },
    });
  });
});

describe('VelocityRule', () => {
  it('passes when fewer than five prior attempts exist', async () => {
    const accountUpdate = jest.fn();
    const auditRecord = jest.fn();
    const auditLog = { record: auditRecord } as unknown as AuditLog;
    const configuration = {
      getInt: jest.fn().mockResolvedValue(5),
      getDuration: jest
        .fn()
        .mockResolvedValueOnce(60)
        .mockResolvedValueOnce(10),
    } as unknown as ConfigurationService;

    await expect(
      new VelocityRule(configuration, auditLog).evaluate(
        context('5.00'),
        transaction({
          account: { update: accountUpdate },
          payment: { count: jest.fn().mockResolvedValue(4) },
        }),
      ),
    ).resolves.toEqual({ passed: true, blockAccount: false });

    expect(accountUpdate).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('blocks after five previous attempts, auditing the system action', async () => {
    const accountUpdate = jest.fn();
    const paymentCount = jest.fn().mockResolvedValue(5);
    const auditRecord = jest.fn();
    const auditLog = { record: auditRecord } as unknown as AuditLog;
    const tx = transaction({
      account: { update: accountUpdate },
      payment: { count: paymentCount },
    });
    const configuration = {
      getInt: jest.fn().mockResolvedValue(5),
      getDuration: jest
        .fn()
        .mockResolvedValueOnce(60)
        .mockResolvedValueOnce(10),
    } as unknown as ConfigurationService;

    await expect(
      new VelocityRule(configuration, auditLog).evaluate(
        context('5.00', { excludePaymentId: 'current-payment' }),
        tx,
      ),
    ).resolves.toEqual({
      passed: false,
      reason: 'too many payment attempts',
      blockAccount: true,
    });

    expect(paymentCount).toHaveBeenCalledWith({
      where: {
        payerId: 'payer-id',
        createdAt: {
          gte: new Date(now.getTime() - 60_000),
          lte: now,
        },
        id: { not: 'current-payment' },
      },
    });
    expect(accountUpdate).toHaveBeenCalledWith({
      where: { id: 'payer-id' },
      data: {
        blockedUntil: new Date(now.getTime() + 10 * 60_000),
        blockReason: 'too many payment attempts',
      },
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
          actorType: 'SYSTEM',
          subjectType: 'account',
          subjectId: 'payer-id',
          ownerAccountId: 'payer-id',
          occurredAt: now,
      }),
      tx,
    );
  });
});
