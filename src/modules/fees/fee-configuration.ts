import { Promotion, PromotionDefinition } from './promotion';

export type FeeRuleType = 'fixed' | 'percentage' | 'tiered';

export interface FeeRule {
  type: FeeRuleType;
  parameters: Readonly<Record<string, string>>;
}

export interface FeeConfiguration {
  getFeeRule(service: string): Promise<FeeRule | undefined>;
  getPromotions(): Promise<readonly Promotion[]>;
  getTimeZone(): Promise<string>;
}

export class InMemoryFeeConfiguration implements FeeConfiguration {
  private readonly rules = new Map<string, FeeRule>();
  private promotions: readonly Promotion[] = [];

  constructor(
    rules: Readonly<Record<string, FeeRule>> = {},
    promotions: readonly PromotionDefinition[] = [],
    private readonly timeZone = 'Africa/Cairo',
  ) {
    for (const [service, rule] of Object.entries(rules)) {
      this.rules.set(service, rule);
    }
    this.setPromotions(promotions);
  }

  async getFeeRule(service: string): Promise<FeeRule | undefined> {
    return this.rules.get(service);
  }

  setFeeRule(service: string, rule: FeeRule): void {
    this.rules.set(service, rule);
  }

  async getPromotions(): Promise<readonly Promotion[]> {
    return this.promotions;
  }

  setPromotions(promotions: readonly PromotionDefinition[]): void {
    this.promotions = promotions.map((promotion) => new Promotion(promotion));
  }

  async getTimeZone(): Promise<string> {
    return this.timeZone;
  }
}
