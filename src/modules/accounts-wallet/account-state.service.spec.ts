import { HttpStatus } from '@nestjs/common';
import { AccountRole, AuditActorType, VerificationLevel } from '@prisma/client';
import { DateTime } from 'luxon';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import { ConfigurationService } from '../configuration/configuration.service';
import { CONFIGURATION_KEYS } from '../configuration';
import { AccountBlockReason } from './account-block-reason';
import { AccountService } from './account.service';

const ACCOUNT_ID = '00000000-0000-4000-8000-000000000001';
const SUPPORT_ID = '00000000-0000-4000-8000-000000000002';

function makeAccount(
  overrides: Partial<{
    role: AccountRole;
    verificationLevel: VerificationLevel;
    createdAt: Date;
    blocked: boolean;
    blockedUntil: Date | null;
    blockReason: string | null;
  }> = {},
) {
  return {
    id: ACCOUNT_ID,
    name: 'Test Account',
    email: 'account@example.test',
    role: AccountRole.CUSTOMER,
    verificationLevel: VerificationLevel.BASIC,
    createdAt: new Date('2026-01-08T12:00:00.000Z'),
    blocked: false,
    blockedUntil: null,
    blockReason: null,
    ...overrides,
  };
}

describe('AccountService account state', () => {
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let auditLog: AuditLog;
  let transaction: {
    account: {
      findUnique: jest.Mock;
      findUniqueOrThrow: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
  };
  let service: AccountService;

  beforeEach(() => {
    transaction = {
      account: {
        findUnique: jest.fn().mockResolvedValue({ role: AccountRole.CUSTOMER }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(
          makeAccount({ verificationLevel: VerificationLevel.VERIFIED }),
        ),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve(makeAccount(data)),
        ),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      $transaction: jest.fn(
        (operation: (tx: typeof transaction) => Promise<unknown>) =>
          operation(transaction),
      ),
    } as unknown as PrismaService;
    configuration = {
      getDuration: jest.fn().mockResolvedValue(7),
    } as unknown as ConfigurationService;
    auditLog = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLog;
    service = new AccountService(prisma, configuration, auditLog);
  });

  it('conditionally upgrades an account at the exact seven-day Cairo boundary and audits the change', async () => {
    const now = new Date('2026-01-16T22:00:00.000Z');
    const createdAt = DateTime.fromJSDate(now, { zone: 'Africa/Cairo' })
      .minus({ days: 7 })
      .toUTC()
      .toJSDate();

    await expect(
      service.upgradeIfEligible(makeAccount({ createdAt }), now),
    ).resolves.toMatchObject({
      verificationLevel: VerificationLevel.VERIFIED,
    });

    expect(configuration.getDuration).toHaveBeenCalledWith(
      CONFIGURATION_KEYS.account.verifiedUpgradeDays,
    );
    expect(transaction.account.updateMany).toHaveBeenCalledWith({
      where: {
        id: ACCOUNT_ID,
        verificationLevel: VerificationLevel.BASIC,
      },
      data: { verificationLevel: VerificationLevel.VERIFIED },
    });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.SYSTEM,
        actorId: null,
        action: 'ACCOUNT_VERIFICATION_UPGRADED',
        subjectType: 'account',
        subjectId: ACCOUNT_ID,
        ownerAccountId: ACCOUNT_ID,
        occurredAt: now,
      }),
      transaction,
    );
  });

  it('does not upgrade or audit a Basic account younger than the configured threshold', async () => {
    const now = new Date('2026-01-16T22:00:00.000Z');
    const createdAt = DateTime.fromJSDate(now, { zone: 'Africa/Cairo' })
      .minus({ days: 6 })
      .toUTC()
      .toJSDate();
    const account = makeAccount({ createdAt });

    await expect(service.upgradeIfEligible(account, now)).resolves.toBe(account);

    expect(transaction.account.updateMany).not.toHaveBeenCalled();
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('leaves Basic accounts unchanged when the upgrade threshold is not configured', async () => {
    const account = makeAccount();
    configuration.getDuration = jest.fn().mockRejectedValue(
      new DomainError(
        'CONFIGURATION_NOT_FOUND',
        'Configuration key is not set',
        HttpStatus.NOT_FOUND,
      ),
    );

    await expect(
      service.upgradeIfEligible(account, new Date('2026-01-16T22:00:00.000Z')),
    ).resolves.toBe(account);

    expect(transaction.account.updateMany).not.toHaveBeenCalled();
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('does not attempt to downgrade or audit an already verified account', async () => {
    const account = makeAccount({
      verificationLevel: VerificationLevel.VERIFIED,
    });

    await expect(
      service.upgradeIfEligible(account, new Date()),
    ).resolves.toBe(account);

    expect(configuration.getDuration).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(
      Object.getOwnPropertyNames(AccountService.prototype).filter((name) =>
        name.toLowerCase().includes('downgrade'),
      ),
    ).toEqual([]);
  });

  it('does not write a second audit when a concurrent upgrade already won', async () => {
    transaction.account.updateMany.mockResolvedValue({ count: 0 });
    const upgraded = makeAccount({
      verificationLevel: VerificationLevel.VERIFIED,
    });
    transaction.account.findUniqueOrThrow.mockResolvedValue(upgraded);

    await expect(
      service.upgradeIfEligible(
        makeAccount(),
        new Date('2026-01-16T22:00:00.000Z'),
      ),
    ).resolves.toBe(upgraded);

    expect(transaction.account.updateMany).toHaveBeenCalledTimes(1);
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('blocks only customers and agents and records the actor, reason, and time', async () => {
    const result = await service.block(
      ACCOUNT_ID,
      AccountBlockReason.SUSPECTED_FRAUD,
      SUPPORT_ID,
    );

    expect(result).toEqual({ id: ACCOUNT_ID, blocked: true });
    expect(transaction.account.update).toHaveBeenCalledWith({
      where: { id: ACCOUNT_ID },
      data: {
        blocked: true,
        blockReason: AccountBlockReason.SUSPECTED_FRAUD,
      },
    });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.ACCOUNT,
        actorId: SUPPORT_ID,
        action: 'ACCOUNT_BLOCKED',
        reason: AccountBlockReason.SUSPECTED_FRAUD,
        subjectType: 'account',
        subjectId: ACCOUNT_ID,
        ownerAccountId: ACCOUNT_ID,
        occurredAt: expect.any(Date),
      }),
      transaction,
    );
  });

  it('rejects attempts to manually block support or admin accounts', async () => {
    transaction.account.findUnique.mockResolvedValue({
      role: AccountRole.SUPPORT,
    });

    await expect(
      service.block(
        ACCOUNT_ID,
        AccountBlockReason.SUSPECTED_FRAUD,
        SUPPORT_ID,
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_BLOCKABLE' });
    expect(transaction.account.update).not.toHaveBeenCalled();
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('unblocks manually or velocity-blocked accounts and audits the actor', async () => {
    const result = await service.unblock(ACCOUNT_ID, SUPPORT_ID);

    expect(result).toEqual({ id: ACCOUNT_ID, blocked: false });
    expect(transaction.account.update).toHaveBeenCalledWith({
      where: { id: ACCOUNT_ID },
      data: {
        blocked: false,
        blockedUntil: null,
        blockReason: null,
      },
    });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.ACCOUNT,
        actorId: SUPPORT_ID,
        action: 'ACCOUNT_UNBLOCKED',
        subjectType: 'account',
        subjectId: ACCOUNT_ID,
      }),
      transaction,
    );
  });
});
