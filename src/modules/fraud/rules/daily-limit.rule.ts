import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { ConfigurationService } from '../../configuration';
import { DomainError } from '../../../shared/domain-error';
import type { Tx } from '../../accounts-wallet';
import type { FraudContext, FraudResult } from '../fraud.types';
import type { FraudRule } from './fraud-rule';
import { getDailyBillTotal } from './daily-total.query';

@Injectable()
export class DailyLimitRule implements FraudRule {
  constructor(private readonly configuration: ConfigurationService) {}

  async evaluate(context: FraudContext, tx: Tx): Promise<FraudResult> {
    const account = await tx.account.findUnique({
      where: { id: context.payerAccountId },
      select: { verificationLevel: true },
    });
    if (!account) {
      throw new DomainError(
        'ACCOUNT_NOT_FOUND',
        'The payment payer account was not found',
        HttpStatus.NOT_FOUND,
        { payerAccountId: context.payerAccountId },
      );
    }

    const dailyLimit = new Decimal(
      (
        await this.configuration.getDailyLimit(account.verificationLevel)
      ).toString(),
    );
    const totalPaid = await getDailyBillTotal(context, tx);
    if (totalPaid.plus(context.billAmount).greaterThan(dailyLimit)) {
      return {
        passed: false,
        reason: 'daily limit exceeded',
        remainingAllowance: Decimal.max(
          dailyLimit.minus(totalPaid),
          new Decimal('0'),
        ),
        blockAccount: false,
      };
    }

    return { passed: true, blockAccount: false };
  }
}
