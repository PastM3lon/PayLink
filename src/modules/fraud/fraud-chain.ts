import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { Tx } from '../accounts-wallet';
import type { FraudContext, FraudResult } from './fraud.types';
import { FRAUD_RULES } from './fraud.tokens';
import type { FraudRule } from './rules/fraud-rule';

@Injectable()
export class FraudChain {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FRAUD_RULES) private readonly rules: readonly FraudRule[],
  ) {}

  async evaluate(ctx: FraudContext, tx?: Tx): Promise<FraudResult> {
    const run = async (transaction: Tx): Promise<FraudResult> => {
      for (const rule of this.rules) {
        const result = await rule.evaluate(ctx, transaction);
        if (!result.passed) {
          return result;
        }
      }

      return { passed: true, blockAccount: false };
    };

    return tx ? run(tx) : this.prisma.$transaction(run);
  }
}
