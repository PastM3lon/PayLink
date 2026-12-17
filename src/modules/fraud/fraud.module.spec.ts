import {
  AmountRangeRule,
  BlockedAccountRule,
  DailyLimitRule,
  VelocityRule,
} from './rules';
import { FRAUD_RULE_ORDER } from './fraud.module';

describe('FraudModule rule order', () => {
  it('registers blocked, amount, daily-limit, then velocity rules', () => {
    expect(FRAUD_RULE_ORDER).toEqual([
      BlockedAccountRule,
      AmountRangeRule,
      DailyLimitRule,
      VelocityRule,
    ]);
  });
});
