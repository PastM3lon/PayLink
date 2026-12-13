import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit';
import { ConfigurationModule } from '../configuration';
import { FraudChain } from './fraud-chain';
import { FRAUD_RULES } from './fraud.tokens';
import {
  AmountRangeRule,
  BlockedAccountRule,
  DailyLimitRule,
  VelocityRule,
} from './rules';
import type { FraudRule } from './rules';

export const FRAUD_RULE_ORDER = [
  BlockedAccountRule,
  AmountRangeRule,
  DailyLimitRule,
  VelocityRule,
] as const;

@Module({
  imports: [PrismaModule, AuditModule, ConfigurationModule],
  providers: [
    BlockedAccountRule,
    AmountRangeRule,
    DailyLimitRule,
    VelocityRule,
    {
      provide: FRAUD_RULES,
      useFactory: (...rules: FraudRule[]) => rules,
      inject: [...FRAUD_RULE_ORDER],
    },
    FraudChain,
  ],
  exports: [FraudChain],
})
export class FraudModule {}
