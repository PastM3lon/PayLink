import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FeeConfiguration,
  FeeRule,
  FeeRuleType,
  InMemoryFeeConfiguration,
} from './fee-configuration';
import { Promotion, PromotionDefinition } from './promotion';

interface FeeConfigurationFile {
  rules: Record<string, FeeRule>;
  promotions: PromotionDefinition[];
}

export class JsonFeeConfiguration implements FeeConfiguration {
  private readonly configuration: InMemoryFeeConfiguration;

  constructor(
    filePath = process.env.PAYLINK_FEE_CONFIG_PATH
      ?? join(process.cwd(), 'config', 'fees.json'),
  ) {
    const contents = readFileSync(filePath, 'utf8');
    const parsed: unknown = JSON.parse(contents);
    const definition = parseConfiguration(parsed);
    this.configuration = new InMemoryFeeConfiguration(
      definition.rules,
      definition.promotions,
    );
  }

  getFeeRule(service: string): FeeRule | undefined {
    return this.configuration.getFeeRule(service);
  }

  setFeeRule(service: string, rule: FeeRule): void {
    this.configuration.setFeeRule(service, rule);
  }

  getPromotions(): readonly Promotion[] {
    return this.configuration.getPromotions();
  }

  setPromotions(promotions: readonly PromotionDefinition[]): void {
    this.configuration.setPromotions(promotions);
  }
}

function parseConfiguration(value: unknown): FeeConfigurationFile {
  if (!isRecord(value) || !isRecord(value.rules) || !Array.isArray(value.promotions)) {
    throw new Error('Fee configuration must contain "rules" and "promotions"');
  }

  const rules: Record<string, FeeRule> = {};
  for (const [service, candidate] of Object.entries(value.rules)) {
    if (!service || !isRecord(candidate) || !isRecord(candidate.parameters)) {
      throw new Error(`Invalid fee rule for service "${service}"`);
    }

    const type = candidate.type;
    if (type !== 'fixed' && type !== 'percentage' && type !== 'tiered') {
      throw new Error(`Invalid fee rule type for service "${service}"`);
    }

    const parameters: Record<string, string> = {};
    for (const [name, parameter] of Object.entries(candidate.parameters)) {
      if (typeof parameter !== 'string' || parameter.trim() === '') {
        throw new Error(`Invalid "${name}" parameter for service "${service}"`);
      }
      parameters[name] = parameter;
    }
    validateParameters(service, type, parameters);
    rules[service] = { type, parameters };
  }

  const promotions = value.promotions.map(parsePromotion);
  return { rules, promotions };
}

function validateParameters(
  service: string,
  type: FeeRuleType,
  parameters: Readonly<Record<string, string>>,
): void {
  const required = {
    fixed: ['amount'],
    percentage: ['percentage', 'minimum'],
    tiered: ['threshold', 'lowFee', 'highFee'],
  }[type];

  for (const key of required) {
    const value = parameters[key];
    if (value === undefined || !/^\d+(\.\d+)?$/.test(value)) {
      throw new Error(`Invalid or missing "${key}" parameter for service "${service}"`);
    }
  }
}

function parsePromotion(value: unknown, index: number): PromotionDefinition {
  if (
    !isRecord(value)
    || !isNonEmptyString(value.id)
    || !isNonEmptyString(value.billerId)
    || !isDateKey(value.startDate)
    || !isDateKey(value.endDate)
    || value.startDate > value.endDate
  ) {
    throw new Error(`Invalid promotion at index ${index}`);
  }

  return {
    id: value.id,
    billerId: value.billerId,
    startDate: value.startDate,
    endDate: value.endDate,
  };
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
