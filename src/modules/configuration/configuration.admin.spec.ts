import { AuditActorType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import type { AuditRecordInput } from '../audit';
import { CONFIGURATION_KEYS } from './configuration.keys';
import { ConfigurationService } from './configuration.service';

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const SETTING_ID = '00000000-0000-4000-8000-000000000002';

describe('ConfigurationService administration', () => {
  let prisma: PrismaService;
  let auditLog: AuditLog;
  let service: ConfigurationService;
  let values: Map<string, string>;
  let settingFindUnique: jest.Mock;
  let promotionFindFirst: jest.Mock;
  let record: jest.Mock;

  beforeEach(() => {
    values = new Map<string, string>([
      [CONFIGURATION_KEYS.paymentAmount.min, '5.00'],
      [CONFIGURATION_KEYS.paymentAmount.max, '10000.00'],
      [CONFIGURATION_KEYS.fees.electricityFixed, '2.50'],
      [CONFIGURATION_KEYS.agent.commissionSharePercent, '40'],
      [CONFIGURATION_KEYS.biller.timeoutSeconds, '10'],
      [CONFIGURATION_KEYS.notification.retryCount, '3'],
    ]);
    settingFindUnique = jest.fn(({ where }: { where: { key: string } }) => {
      const value = values.get(where.key);
      return Promise.resolve(
        value === undefined
          ? null
          : {
              id: SETTING_ID,
              key: where.key,
              value,
              updatedBy: ADMIN_ID,
              updatedAt: new Date('2026-12-01T00:00:00.000Z'),
            },
      );
    });
    promotionFindFirst = jest.fn().mockResolvedValue(null);
    const tx = {
      configurationSetting: {
        findUnique: settingFindUnique,
        findMany: jest.fn(async () =>
          [...values.entries()].map(([key, value]) => ({
            id: SETTING_ID,
            key,
            value,
            updatedBy: ADMIN_ID,
            updatedAt: new Date('2026-12-01T00:00:00.000Z'),
          })),
        ),
        update: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { key: string };
            data: { value: string; updatedBy: string; updatedAt: Date };
          }) => {
            values.set(where.key, data.value);
            return {
              id: SETTING_ID,
              key: where.key,
              ...data,
            };
          },
        ),
      },
      promotion: { findFirst: promotionFindFirst },
    };
    prisma = {
      $transaction: jest.fn(
        (operation: (client: typeof tx) => Promise<unknown>) =>
          operation(tx),
      ),
      configurationSetting: { findUnique: settingFindUnique },
      promotion: { findFirst: promotionFindFirst },
    } as unknown as PrismaService;
    record = jest.fn().mockResolvedValue(undefined);
    auditLog = { record } as unknown as AuditLog;
    service = new ConfigurationService(prisma, auditLog);
  });

  it('updates a setting atomically, records old/new values, and invalidates cache', async () => {
    const key = CONFIGURATION_KEYS.fees.electricityFixed;
    await expect(service.get(key)).resolves.toBe('2.50');

    await expect(service.update(key, '3.00', ADMIN_ID)).resolves.toMatchObject({
      key,
      value: '3.00',
    });
    await expect(service.get(key)).resolves.toBe('3.00');

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: AuditActorType.ACCOUNT,
        actorId: ADMIN_ID,
        action: 'CONFIGURATION_UPDATED',
        subjectType: 'configuration',
        subjectId: SETTING_ID,
        oldValue: '2.50',
        newValue: '3.00',
      } satisfies Partial<AuditRecordInput>),
      expect.any(Object),
    );
  });

  it.each([
    [
      CONFIGURATION_KEYS.fees.electricityFixed,
      '-0.01',
      'CONFIGURATION_INVALID_FEE',
    ],
    [
      CONFIGURATION_KEYS.paymentAmount.min,
      '10000.01',
      'CONFIGURATION_INVALID_AMOUNT_RANGE',
    ],
    [
      CONFIGURATION_KEYS.agent.commissionSharePercent,
      '100.01',
      'CONFIGURATION_INVALID_COMMISSION',
    ],
    [
      CONFIGURATION_KEYS.biller.timeoutSeconds,
      '0',
      'CONFIGURATION_INVALID_TIMEOUT',
    ],
    [
      CONFIGURATION_KEYS.notification.retryCount,
      '-1',
      'CONFIGURATION_INVALID_RETRY_COUNT',
    ],
  ])('rejects invalid %s values', async (key, value, code) => {
    await expect(service.update(key, value, ADMIN_ID)).rejects.toMatchObject({
      code,
    });
    expect(record).not.toHaveBeenCalled();
  });

  it('rejects a promotion end date before its start date', async () => {
    await expect(
      service.validatePromotion({
        billerId: '00000000-0000-4000-8000-000000000010',
        startDate: new Date('2026-12-20T00:00:00.000Z'),
        endDate: new Date('2026-12-19T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({
      code: 'INVALID_PROMOTION_DATE_RANGE',
    });
    expect(promotionFindFirst).not.toHaveBeenCalled();
  });

  it('rejects inclusive overlapping promotions for the same biller', async () => {
    promotionFindFirst.mockResolvedValue({ id: 'existing-promotion' });

    await expect(
      service.validatePromotion({
        billerId: '00000000-0000-4000-8000-000000000010',
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-20T00:00:00.000Z'),
      }),
    ).rejects.toBeInstanceOf(DomainError);
    expect(promotionFindFirst).toHaveBeenCalledWith({
      where: {
        startDate: { lte: new Date('2026-12-20T00:00:00.000Z') },
        endDate: { gte: new Date('2026-12-10T00:00:00.000Z') },
      },
      select: { id: true },
    });
  });

  it('rejects overlapping promotions even when they target different billers', async () => {
    promotionFindFirst.mockResolvedValue({ id: 'existing-promotion' });

    await expect(
      service.validatePromotion({
        billerId: '00000000-0000-4000-8000-000000000011',
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-20T00:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'PROMOTION_DATE_OVERLAP' });

    expect(promotionFindFirst).toHaveBeenCalledWith({
      where: {
        startDate: { lte: new Date('2026-12-20T00:00:00.000Z') },
        endDate: { gte: new Date('2026-12-10T00:00:00.000Z') },
      },
      select: { id: true },
    });
  });
});
