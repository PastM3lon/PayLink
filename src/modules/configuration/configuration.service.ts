import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditActorType, Prisma, VerificationLevel } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import type { Money } from '../../shared/money';
import { AuditLog } from '../audit';
import {
  CONFIGURATION_CACHE_TTL_MS,
  CONFIGURATION_KEYS,
} from './configuration.keys';
import type {
  AmountRange,
  ConfigurationValue,
  DailyLimitLevel,
} from './configuration.types';

interface CachedConfigurationValue {
  value: string;
  expiresAt: number;
}

export interface ConfigurationSettingView {
  key: string;
  value: string;
  updatedAt: Date;
}

export interface PromotionDateRange {
  billerId: string;
  startDate: Date;
  endDate: Date;
  excludePromotionId?: string;
}

export interface PromotionSettingView {
  id: string;
  billerId: string;
  startDate: Date;
  endDate: Date;
}

function collectConfigurationKeys(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectConfigurationKeys);
  }
  return [];
}

const CONFIGURATION_KEY_SET = new Set(
  collectConfigurationKeys(CONFIGURATION_KEYS),
);

function invalidConfiguration(
  code: string,
  message: string,
  key: string,
): DomainError {
  return new DomainError(code, message, HttpStatus.BAD_REQUEST, { key });
}

@Injectable()
export class ConfigurationService {
  private readonly cache = new Map<string, CachedConfigurationValue>();
  private cacheVersion = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLog,
  ) {}

  /**
   * Returns the stored configuration value.
   */
  async get(key: string): Promise<ConfigurationValue> {
    const now = Date.now();
    for (const [cachedKey, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(cachedKey);
      }
    }

    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    if (cached) {
      this.cache.delete(key);
    }

    const cacheVersion = this.cacheVersion;
    const setting = await this.prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true },
    });

    if (!setting) {
      throw new DomainError(
        'CONFIGURATION_NOT_FOUND',
        `Configuration key "${key}" is not set`,
        HttpStatus.NOT_FOUND,
        { key },
      );
    }

    if (cacheVersion === this.cacheVersion) {
      this.cache.set(key, {
        value: setting.value,
        expiresAt: Date.now() + CONFIGURATION_CACHE_TTL_MS,
      });
    }

    return setting.value;
  }

  async getMoney(key: string): Promise<Money> {
    const rawValue = await this.get(key);
    const value = rawValue.trim();
    if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_MONEY',
        `Configuration key "${key}" must contain a decimal value`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }

    const amount = new Decimal(value);
    if (!amount.isFinite()) {
      throw new DomainError(
        'CONFIGURATION_INVALID_MONEY',
        `Configuration key "${key}" must contain a finite decimal value`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }

    return amount;
  }

  async getInt(key: string): Promise<number> {
    const rawValue = (await this.get(key)).trim();
    if (!/^-?\d+$/.test(rawValue)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_INTEGER',
        `Configuration key "${key}" must contain an integer`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }

    const value = Number(rawValue);
    if (!Number.isSafeInteger(value)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_INTEGER',
        `Configuration key "${key}" is outside the safe integer range`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
    return value;
  }

  /**
   * Returns a non-negative integer in the unit encoded by the configuration key.
   */
  async getDuration(key: string): Promise<number> {
    const rawValue = (await this.get(key)).trim();
    if (!/^\d+$/.test(rawValue)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_DURATION',
        `Configuration key "${key}" must contain a non-negative integer duration`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }

    const value = Number(rawValue);
    if (!Number.isSafeInteger(value)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_DURATION',
        `Configuration key "${key}" is outside the safe duration range`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
    return value;
  }

  async getDailyLimit(level: DailyLimitLevel): Promise<Money> {
    let key: string;
    if (level === VerificationLevel.BASIC) {
      key = CONFIGURATION_KEYS.dailyLimits.basic;
    } else if (level === VerificationLevel.VERIFIED) {
      key = CONFIGURATION_KEYS.dailyLimits.verified;
    } else {
      throw new DomainError(
        'CONFIGURATION_INVALID_DAILY_LIMIT_LEVEL',
        'A supported verification level is required',
        HttpStatus.BAD_REQUEST,
        { level },
      );
    }

    const limit = await this.getMoney(key);
    if (!limit.isPositive()) {
      throw new DomainError(
        'CONFIGURATION_INVALID_DAILY_LIMIT',
        `Configuration key "${key}" must be greater than zero`,
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
    return limit;
  }

  async getAmountRange(): Promise<AmountRange> {
    const [min, max] = await Promise.all([
      this.getMoney(CONFIGURATION_KEYS.paymentAmount.min),
      this.getMoney(CONFIGURATION_KEYS.paymentAmount.max),
    ]);

    if (!min.isPositive() || !max.isPositive() || min.greaterThan(max)) {
      throw new DomainError(
        'CONFIGURATION_INVALID_AMOUNT_RANGE',
        'Configured payment amount bounds must be positive and minimum cannot exceed maximum',
        HttpStatus.BAD_REQUEST,
        {
          min: min.toString(),
          max: max.toString(),
        },
      );
    }

    return { min, max };
  }

  async list(): Promise<ConfigurationSettingView[]> {
    return this.prisma.configurationSetting.findMany({
      select: { key: true, value: true, updatedAt: true },
      orderBy: { key: 'asc' },
    });
  }

  async getPromotions(): Promise<PromotionSettingView[]> {
    return this.prisma.promotion.findMany({
      select: {
        id: true,
        billerId: true,
        startDate: true,
        endDate: true,
      },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
  }

  async getSetting(key: string): Promise<ConfigurationSettingView> {
    const setting = await this.prisma.configurationSetting.findUnique({
      where: { key },
      select: { key: true, value: true, updatedAt: true },
    });
    if (!setting) {
      throw new DomainError(
        'CONFIGURATION_NOT_FOUND',
        `Configuration key "${key}" is not set`,
        HttpStatus.NOT_FOUND,
        { key },
      );
    }
    return setting;
  }

  async update(
    key: string,
    value: string,
    admin: string,
  ): Promise<ConfigurationSettingView> {
    if (!CONFIGURATION_KEY_SET.has(key)) {
      throw new DomainError(
        'CONFIGURATION_NOT_EDITABLE',
        'The configuration key is not available for administration',
        HttpStatus.NOT_FOUND,
        { key },
      );
    }
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > 191) {
      throw invalidConfiguration(
        'CONFIGURATION_INVALID_VALUE',
        'Configuration values must contain between 1 and 191 characters',
        key,
      );
    }
    if (typeof admin !== 'string' || admin.trim().length === 0) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid administrator account is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const normalizedValue = value.trim();
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.configurationSetting.findUnique({
        where: { key },
      });
      if (!current) {
        throw new DomainError(
          'CONFIGURATION_NOT_FOUND',
          `Configuration key "${key}" is not set`,
          HttpStatus.NOT_FOUND,
          { key },
        );
      }

      await this.validateValue(key, normalizedValue, tx);
      const occurredAt = new Date();
      const setting = await tx.configurationSetting.update({
        where: { key },
        data: {
          value: normalizedValue,
          updatedBy: admin,
          updatedAt: occurredAt,
        },
        select: { key: true, value: true, updatedAt: true },
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: admin,
          action: 'CONFIGURATION_UPDATED',
          reason: 'Configuration value updated by an administrator',
          subjectType: 'configuration',
          subjectId: current.id,
          ownerAccountId: null,
          oldValue: current.value,
          newValue: normalizedValue,
          occurredAt,
        },
        tx,
      );

      return setting;
    });

    this.invalidate(key);
    return updated;
  }

  async validatePromotion(
    range: PromotionDateRange,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const startDate = normalizeDateOnly(range.startDate);
    const endDate = normalizeDateOnly(range.endDate);
    if (!range.billerId || endDate < startDate) {
      throw new DomainError(
        'INVALID_PROMOTION_DATE_RANGE',
        'Promotion end date must be on or after its start date',
        HttpStatus.BAD_REQUEST,
        { field: 'dateRange' },
      );
    }

    const where = {
      startDate: { lte: endDate },
      endDate: { gte: startDate },
      ...(range.excludePromotionId
        ? { id: { not: range.excludePromotionId } }
        : {}),
    };
    const overlapping = tx
      ? await tx.promotion.findFirst({ where, select: { id: true } })
      : await this.prisma.promotion.findFirst({ where, select: { id: true } });
    if (overlapping) {
      throw new DomainError(
        'PROMOTION_DATE_OVERLAP',
        'Promotion dates cannot overlap another promotion',
        HttpStatus.CONFLICT,
        { billerId: range.billerId },
      );
    }
  }

  private async validateValue(
    key: string,
    value: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (key.startsWith('fee.')) {
      const amount = parseConfigurationDecimal(key, value);
      if (amount.isNegative()) {
        throw invalidConfiguration(
          'CONFIGURATION_INVALID_FEE',
          'Fee values cannot be negative',
          key,
        );
      }
    }

    if (
      key === CONFIGURATION_KEYS.paymentAmount.min ||
      key === CONFIGURATION_KEYS.paymentAmount.max
    ) {
      const proposed = parseConfigurationDecimal(key, value);
      const otherKey =
        key === CONFIGURATION_KEYS.paymentAmount.min
          ? CONFIGURATION_KEYS.paymentAmount.max
          : CONFIGURATION_KEYS.paymentAmount.min;
      const other = await tx.configurationSetting.findUnique({
        where: { key: otherKey },
        select: { value: true },
      });
      if (!proposed.isPositive()) {
        throw invalidConfiguration(
          'CONFIGURATION_INVALID_AMOUNT_RANGE',
          'Payment amount bounds must be greater than zero',
          key,
        );
      }
      if (other) {
        const minimum =
          key === CONFIGURATION_KEYS.paymentAmount.min
            ? proposed
            : parseConfigurationDecimal(otherKey, other.value);
        const maximum =
          key === CONFIGURATION_KEYS.paymentAmount.max
            ? proposed
            : parseConfigurationDecimal(otherKey, other.value);
        if (minimum.greaterThan(maximum)) {
          throw invalidConfiguration(
            'CONFIGURATION_INVALID_AMOUNT_RANGE',
            'Payment minimum cannot exceed its maximum',
            key,
          );
        }
      }
    }

    if (key === CONFIGURATION_KEYS.agent.commissionSharePercent) {
      const commission = parseConfigurationDecimal(key, value);
      if (commission.isNegative() || commission.greaterThan(100)) {
        throw invalidConfiguration(
          'CONFIGURATION_INVALID_COMMISSION',
          'Agent commission share must be between 0 and 100 percent',
          key,
        );
      }
    }

    if (key === CONFIGURATION_KEYS.biller.timeoutSeconds) {
      const timeout = Number(value);
      if (
        !/^\d+$/.test(value) ||
        !Number.isSafeInteger(timeout) ||
        timeout < 1
      ) {
        throw invalidConfiguration(
          'CONFIGURATION_INVALID_TIMEOUT',
          'Biller timeout must be a positive whole number of seconds',
          key,
        );
      }
    }

    if (key === CONFIGURATION_KEYS.notification.retryCount) {
      const retryCount = Number(value);
      if (
        !/^-?\d+$/.test(value) ||
        !Number.isSafeInteger(retryCount) ||
        retryCount < 0
      ) {
        throw invalidConfiguration(
          'CONFIGURATION_INVALID_RETRY_COUNT',
          'Notification retry count cannot be negative',
          key,
        );
      }
    }
  }

  invalidate(key?: string): void {
    if (key === undefined) {
      this.cache.clear();
    } else {
      this.cache.delete(key);
    }
    this.cacheVersion += 1;
  }
}

function parseConfigurationDecimal(key: string, value: string): Decimal {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
    throw invalidConfiguration(
      'CONFIGURATION_INVALID_VALUE',
      'Configuration value must be a decimal number',
      key,
    );
  }
  return new Decimal(value);
}

function normalizeDateOnly(date: Date): Date {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new DomainError(
      'INVALID_PROMOTION_DATE_RANGE',
      'Promotion dates must be valid dates',
      HttpStatus.BAD_REQUEST,
      { field: 'dateRange' },
    );
  }
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
