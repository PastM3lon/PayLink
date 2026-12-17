import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError } from '../../../shared/domain-error';
import type { FraudContext, FraudResult } from '../fraud.types';
import type { FraudRule } from './fraud-rule';
import type { Tx } from '../../accounts-wallet';

@Injectable()
export class BlockedAccountRule implements FraudRule {
  async evaluate(context: FraudContext, tx: Tx): Promise<FraudResult> {
    const account = await tx.account.findUnique({
      where: { id: context.payerAccountId },
      select: { blocked: true, blockedUntil: true },
    });
    if (!account) {
      throw new DomainError(
        'ACCOUNT_NOT_FOUND',
        'The payment payer account was not found',
        HttpStatus.NOT_FOUND,
        { payerAccountId: context.payerAccountId },
      );
    }

    if (account.blocked) {
      return {
        passed: false,
        reason: 'account blocked',
        blockAccount: false,
      };
    }

    if (account.blockedUntil && account.blockedUntil > context.now) {
      return {
        passed: false,
        reason: 'account temporarily blocked',
        blockAccount: false,
      };
    }

    return { passed: true, blockAccount: false };
  }
}
