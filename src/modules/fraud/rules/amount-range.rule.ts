import { Injectable } from '@nestjs/common';
import { ConfigurationService } from '../../configuration';
import type { Tx } from '../../accounts-wallet';
import type { FraudContext, FraudResult } from '../fraud.types';
import type { FraudRule } from './fraud-rule';

@Injectable()
export class AmountRangeRule implements FraudRule {
  constructor(private readonly configuration: ConfigurationService) {}

  async evaluate(context: FraudContext, tx: Tx): Promise<FraudResult> {
    void tx;
    const { min, max } = await this.configuration.getAmountRange();
    if (
      !context.billAmount.isFinite() ||
      context.billAmount.lessThan(min) ||
      context.billAmount.greaterThan(max)
    ) {
      return {
        passed: false,
        reason: 'Amount outside the allowed payment range.',
        blockAccount: false,
      };
    }

    return { passed: true, blockAccount: false };
  }
}
