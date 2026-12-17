import Decimal from 'decimal.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { FeeConfiguration } from './fee-configuration';
import { DomainError } from '../../shared/domain-error';
import {
  FixedFeeStrategy,
  PercentageFeeStrategy,
  TieredFeeStrategy,
  FeeStrategy,
  DecimalInput,
} from './fee-strategy';

export const FEE_CONFIGURATION = 'FEE_CONFIGURATION';

export class FeeQuote {
  constructor(
    readonly billAmount: Decimal,
    readonly fee: Decimal,
    readonly total: Decimal,
    readonly isPromotional: boolean,
  ) {}

  toJSON(): { billAmount: string; fee: string; total: string; isPromotional: boolean } {
    return {
      billAmount: this.billAmount.toFixed(2),
      fee: this.fee.toFixed(2),
      total: this.total.toFixed(2),
      isPromotional: this.isPromotional,
    };
  }
}

@Injectable()
export class FeeCalculator {
  private readonly fixed = new FixedFeeStrategy();
  private readonly percentage = new PercentageFeeStrategy();
  private readonly tiered = new TieredFeeStrategy();

  constructor(
    @Inject(FEE_CONFIGURATION) private readonly configuration: FeeConfiguration,
  ) {}

  async calculate(
    billerId: string,
    service: string,
    billAmount: DecimalInput,
    now: Date = new Date(),
  ): Promise<FeeQuote> {
    const amount = new Decimal(billAmount);
    const [promotions, timeZone] = await Promise.all([
      this.configuration.getPromotions(),
      this.configuration.getTimeZone(),
    ]);
    const promotional = promotions.some((promotion) =>
      promotion.isActive(billerId, now, timeZone),
    );

    let fee: Decimal;
    if (promotional) {
      fee = new Decimal(0);
    } else {
      const rule = await this.configuration.getFeeRule(service);
      if (!rule) {
        throw new DomainError(
          'FEE_RULE_NOT_FOUND',
          `No fee rule configured for service "${service}"`,
          HttpStatus.INTERNAL_SERVER_ERROR,
          { service },
        );
      }
      fee = this.strategyFor(rule.type).calculate(amount, rule.parameters);
    }

    fee = fee.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const total = amount.plus(fee).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const roundedAmount = amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    return new FeeQuote(roundedAmount, fee, total, promotional);
  }

  private strategyFor(type: 'fixed' | 'percentage' | 'tiered'): FeeStrategy {
    switch (type) {
      case 'fixed':
        return this.fixed;
      case 'percentage':
        return this.percentage;
      case 'tiered':
        return this.tiered;
    }
  }
}
