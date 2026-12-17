import { Promotion, PromotionDefinition } from './promotion';

export type FeeRuleType = 'fixed' | 'percentage' | 'tiered';

export interface FeeRule {
  type: FeeRuleType;
  parameters: Readonly<Record<string, string>>;
}

export interface FeeConfiguration {
  getFeeRule(service: string): FeeRule | undefined;
  setFeeRule(service: string, rule: FeeRule): void;
  getPromotions(): readonly Promotion[];
  setPromotions(promotions: readonly PromotionDefinition[]): void;
}

export class InMemoryFeeConfiguration implements FeeConfiguration {
  private readonly rules = new Map<string, FeeRule>();
  private promotions: readonly Promotion[] = [];

  constructor(
    rules: Readonly<Record<string, FeeRule>> = {},
    promotions: readonly PromotionDefinition[] = [],
  ) {
    for (const [service, rule] of Object.entries(rules)) {
      this.rules.set(service, rule);
    }
    this.setPromotions(promotions);
  }

  getFeeRule(service: string): FeeRule | undefined {
    return this.rules.get(service);
  }

  setFeeRule(service: string, rule: FeeRule): void {
    this.rules.set(service, rule);
  }

  getPromotions(): readonly Promotion[] {
    return this.promotions;
  }

  setPromotions(promotions: readonly PromotionDefinition[]): void {
    this.promotions = promotions.map((promotion) => new Promotion(promotion));
  }
}
