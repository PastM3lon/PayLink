import { HttpStatus, Injectable } from '@nestjs/common';
import { VerificationLevel } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import type { Money } from '../../shared/money';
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

@Injectable()
export class ConfigurationService {
  private readonly cache = new Map<string, CachedConfigurationValue>();
  private cacheVersion = 0;

  constructor(private readonly prisma: PrismaService) {}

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

  invalidate(key?: string): void {
    if (key === undefined) {
      this.cache.clear();
    } else {
      this.cache.delete(key);
    }
    this.cacheVersion += 1;
  }
}
