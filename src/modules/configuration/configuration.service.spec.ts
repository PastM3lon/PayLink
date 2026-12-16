import { VerificationLevel } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import {
  CONFIGURATION_CACHE_TTL_MS,
  CONFIGURATION_KEYS,
} from './configuration.keys';
import { ConfigurationService } from './configuration.service';

describe('ConfigurationService typed accessors', () => {
  let service: ConfigurationService;
  let findUnique: jest.Mock;
  let values: Map<string, string>;

  beforeEach(() => {
    values = new Map<string, string>();
    findUnique = jest.fn(({ where }: { where: { key: string } }) => {
      const value = values.get(where.key);
      return Promise.resolve(value === undefined ? null : { value });
    });
    const prisma = {
      configurationSetting: { findUnique },
    } as unknown as PrismaService;
    service = new ConfigurationService(prisma, {} as AuditLog);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns Decimal money values and numeric integer/duration values', async () => {
    values.set(CONFIGURATION_KEYS.dailyLimits.basic, '5000.00');
    values.set(CONFIGURATION_KEYS.dailyLimits.verified, '30000.00');
    values.set(CONFIGURATION_KEYS.paymentAmount.min, '5.00');
    values.set(CONFIGURATION_KEYS.paymentAmount.max, '10000.00');
    values.set(CONFIGURATION_KEYS.velocity.maxPayments, '5');
    values.set(CONFIGURATION_KEYS.biller.timeoutSeconds, '10');

    const dailyLimit = await service.getDailyLimit(VerificationLevel.BASIC);
    const verifiedLimit = await service.getMoney(
      CONFIGURATION_KEYS.dailyLimits.verified,
    );
    const amountRange = await service.getAmountRange();

    expect(dailyLimit).toBeInstanceOf(Decimal);
    expect(dailyLimit.toFixed(2)).toBe('5000.00');
    expect(verifiedLimit.toFixed(2)).toBe('30000.00');
    expect(amountRange.min).toBeInstanceOf(Decimal);
    expect(amountRange.max).toBeInstanceOf(Decimal);
    expect(amountRange.min.toFixed(2)).toBe('5.00');
    expect(amountRange.max.toFixed(2)).toBe('10000.00');
    await expect(
      service.getInt(CONFIGURATION_KEYS.velocity.maxPayments),
    ).resolves.toBe(5);
    await expect(
      service.getDuration(CONFIGURATION_KEYS.biller.timeoutSeconds),
    ).resolves.toBe(10);
  });

  it('throws a domain error when a setting is missing', async () => {
    await expect(service.getMoney('test.missing')).rejects.toMatchObject({
      code: 'CONFIGURATION_NOT_FOUND',
      details: { key: 'test.missing' },
    });
  });

  it('rejects malformed money, integer, and duration values', async () => {
    values.set('test.money', 'NaN');
    values.set('test.integer', '1.2');
    values.set('test.duration', '-1');

    await expect(service.getMoney('test.money')).rejects.toMatchObject({
      code: 'CONFIGURATION_INVALID_MONEY',
    });
    await expect(service.getInt('test.integer')).rejects.toMatchObject({
      code: 'CONFIGURATION_INVALID_INTEGER',
    });
    await expect(service.getDuration('test.duration')).rejects.toMatchObject({
      code: 'CONFIGURATION_INVALID_DURATION',
    });
  });

  it('caches lookups until the TTL expires and then reloads the value', async () => {
    let now = 1_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    values.set('test.cached', '5');

    await expect(service.getInt('test.cached')).resolves.toBe(5);
    values.set('test.cached', '6');
    now += CONFIGURATION_CACHE_TTL_MS - 1;
    await expect(service.getInt('test.cached')).resolves.toBe(5);
    now += 1;
    await expect(service.getInt('test.cached')).resolves.toBe(6);
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('immediately reloads changes after invalidating one key or the full cache', async () => {
    values.set('test.invalidate', '5');
    await expect(service.getInt('test.invalidate')).resolves.toBe(5);

    values.set('test.invalidate', '6');
    service.invalidate('test.invalidate');
    await expect(service.getInt('test.invalidate')).resolves.toBe(6);

    values.set('test.invalidate', '7');
    service.invalidate();
    await expect(service.getInt('test.invalidate')).resolves.toBe(7);
    expect(findUnique).toHaveBeenCalledTimes(3);
  });

  it('rejects unsupported daily-limit levels and inverted amount ranges', async () => {
    values.set(CONFIGURATION_KEYS.paymentAmount.min, '10.00');
    values.set(CONFIGURATION_KEYS.paymentAmount.max, '5.00');

    await expect(
      service.getDailyLimit('UNKNOWN' as VerificationLevel),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(service.getAmountRange()).rejects.toMatchObject({
      code: 'CONFIGURATION_INVALID_AMOUNT_RANGE',
    });
  });
});
