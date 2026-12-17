import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  AuditActorType,
  PaymentState,
  VerificationLevel,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { DateTime } from 'luxon';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createFixtureScope,
  createTestAccount,
  createTestPayment,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';
import { AccountBlockReason } from './account-block-reason';
import { AccountService } from './account.service';
import { FraudChain } from '../fraud';

describe('Account state (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accountService: AccountService;
  let configuration: ConfigurationService;
  let fraudChain: FraudChain;
  let fixtures = createFixtureScope();
  let savedUpgradeSetting:
    | { value: string; updatedBy: string; updatedAt: Date }
    | null
    | undefined;

  jest.setTimeout(60_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    accountService = app.get(AccountService);
    configuration = app.get(ConfigurationService);
    fraudChain = app.get(FraudChain);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    savedUpgradeSetting = undefined;
  });

  afterEach(async () => {
    if (savedUpgradeSetting !== undefined) {
      const key = CONFIGURATION_KEYS.account.verifiedUpgradeDays;
      if (savedUpgradeSetting) {
        await prisma.configurationSetting.update({
          where: { key },
          data: savedUpgradeSetting,
        });
      } else {
        await prisma.configurationSetting.deleteMany({ where: { key } });
      }
      configuration.invalidate(key);
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  async function ensureUpgradeSetting(updatedBy: string): Promise<void> {
    const key = CONFIGURATION_KEYS.account.verifiedUpgradeDays;
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true, updatedBy: true, updatedAt: true },
    });
    if (savedUpgradeSetting === undefined) {
      savedUpgradeSetting = existing;
    }

    if (existing) {
      await prisma.configurationSetting.update({
        where: { key },
        data: { value: '7', updatedBy },
      });
    } else {
      const created = await prisma.configurationSetting.create({
        data: { key, value: '7', updatedBy, updatedAt: new Date() },
      });
      fixtures.configurationSettingIds.add(created.id);
    }
    configuration.invalidate(key);
  }

  it('upgrades an eligible account once and writes a SYSTEM audit record', async () => {
    const admin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    const customer = await createTestAccount(prisma, fixtures);
    await ensureUpgradeSetting(admin.accountId);

    const now = new Date();
    const createdAt = DateTime.fromJSDate(now, { zone: 'Africa/Cairo' })
      .minus({ days: 8 })
      .toUTC()
      .toJSDate();
    await prisma.account.update({
      where: { id: customer.accountId },
      data: { createdAt },
    });
    const account = await prisma.account.findUniqueOrThrow({
      where: { id: customer.accountId },
    });

    await expect(
      accountService.upgradeIfEligible(account, now),
    ).resolves.toMatchObject({
      verificationLevel: VerificationLevel.VERIFIED,
    });
    await expect(
      prisma.auditRecord.findMany({
        where: {
          actorType: AuditActorType.SYSTEM,
          action: 'ACCOUNT_VERIFICATION_UPGRADED',
          subjectType: 'account',
          subjectId: customer.accountId,
        },
      }),
    ).resolves.toHaveLength(1);
  });

  it('rejects blocked payer attempts, preserves in-flight payments, and unblocks velocity state', async () => {
    const support = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.SUPPORT,
    );
    const admin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    const customer = await createTestAccount(prisma, fixtures);
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      customer.accountId,
      '50.00',
    );

    const blocked = await request(app.getHttpServer())
      .post(`/accounts/${customer.accountId}/block`)
      .set('X-Account-Id', support.accountId)
      .send({ reason: AccountBlockReason.SUSPECTED_FRAUD });

    expect(blocked.status).toBe(200);
    expect(blocked.body).toEqual({ id: customer.accountId, blocked: true });
    await expect(
      prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    ).resolves.toMatchObject({ state: PaymentState.INITIATED });
    await expect(
      fraudChain.evaluate({
        payerAccountId: customer.accountId,
        billAmount: new Decimal('50.00'),
        now: new Date(),
        excludePaymentId: paymentId,
      }),
    ).resolves.toEqual({
      passed: false,
      reason: 'account blocked',
      blockAccount: false,
    });
    await expect(
      prisma.auditRecord.findFirstOrThrow({
        where: {
          subjectType: 'account',
          subjectId: customer.accountId,
          action: 'ACCOUNT_BLOCKED',
        },
      }),
    ).resolves.toMatchObject({
      actorType: AuditActorType.ACCOUNT,
      actorId: support.accountId,
      reason: AccountBlockReason.SUSPECTED_FRAUD,
      occurredAt: expect.any(Date),
    });

    const blockedUntil = new Date(Date.now() + 10 * 60_000);
    await prisma.account.update({
      where: { id: customer.accountId },
      data: {
        blocked: true,
        blockedUntil,
        blockReason: AccountBlockReason.SUSPECTED_FRAUD,
      },
    });
    const unblocked = await request(app.getHttpServer())
      .post(`/accounts/${customer.accountId}/unblock`)
      .set('X-Account-Id', admin.accountId);

    expect(unblocked.status).toBe(200);
    expect(unblocked.body).toEqual({ id: customer.accountId, blocked: false });
    await expect(
      prisma.account.findUniqueOrThrow({
        where: { id: customer.accountId },
      }),
    ).resolves.toMatchObject({
      blocked: false,
      blockedUntil: null,
      blockReason: null,
    });
    await expect(
      prisma.auditRecord.findFirstOrThrow({
        where: {
          subjectType: 'account',
          subjectId: customer.accountId,
          action: 'ACCOUNT_UNBLOCKED',
        },
      }),
    ).resolves.toMatchObject({
      actorType: AuditActorType.ACCOUNT,
      actorId: admin.accountId,
    });
  });
});
