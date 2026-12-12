import type { VerificationLevel } from '@prisma/client';
import type { Money } from '../../shared/money';

export type ConfigurationValue = string;

export type DailyLimitLevel = VerificationLevel;

export interface AmountRange {
  min: Money;
  max: Money;
}
