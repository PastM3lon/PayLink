import Decimal from 'decimal.js';

export type DecimalInput = string | Decimal;

export interface FeeStrategy {
  calculate(amount: Decimal, parameters: Readonly<Record<string, string>>): Decimal;
}

export class FixedFeeStrategy implements FeeStrategy {
  calculate(_amount: Decimal, parameters: Readonly<Record<string, string>>): Decimal {
    return new Decimal(parameters.amount);
  }
}

export class PercentageFeeStrategy implements FeeStrategy {
  calculate(amount: Decimal, parameters: Readonly<Record<string, string>>): Decimal {
    const fee = amount.mul(parameters.percentage).div(100);
    const minimum = new Decimal(parameters.minimum);
    return Decimal.max(fee, minimum);
  }
}

export class TieredFeeStrategy implements FeeStrategy {
  calculate(amount: Decimal, parameters: Readonly<Record<string, string>>): Decimal {
    return amount.lte(parameters.threshold)
      ? new Decimal(parameters.lowFee)
      : new Decimal(parameters.highFee);
  }
}
