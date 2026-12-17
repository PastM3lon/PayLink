import { Injectable } from '@nestjs/common';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../modules/configuration';
import type {
  FeeConfiguration,
  FeeRule,
  FeeRuleType,
} from './fee-configuration';
import { Promotion } from './promotion';

const SERVICE_RULES: Readonly<
  Record<string, { type: FeeRuleType; parameters: Readonly<Record<string, string>> }>
> = {
  electricity: {
    type: 'fixed',
    parameters: { amount: CONFIGURATION_KEYS.fees.electricityFixed },
  },
  water: {
    type: 'fixed',
    parameters: { amount: CONFIGURATION_KEYS.fees.waterFixed },
  },
  mobile: {
    type: 'percentage',
    parameters: {
      percentage: CONFIGURATION_KEYS.fees.mobileRatePercent,
      minimum: CONFIGURATION_KEYS.fees.mobileMinimum,
    },
  },
  internet: {
    type: 'tiered',
    parameters: {
      threshold: CONFIGURATION_KEYS.fees.internetThreshold,
      lowFee: CONFIGURATION_KEYS.fees.internetUpToThreshold,
      highFee: CONFIGURATION_KEYS.fees.internetAboveThreshold,
    },
  },
};

@Injectable()
export class ConfigurationFeeConfiguration implements FeeConfiguration {
  constructor(private readonly configuration: ConfigurationService) {}

  async getFeeRule(service: string): Promise<FeeRule | undefined> {
    const definition = SERVICE_RULES[service.trim().toLowerCase()];
    if (!definition) {
      return undefined;
    }

    const parameters = await Promise.all(
      Object.entries(definition.parameters).map(
        async ([name, key]): Promise<[string, string]> => [
          name,
          await this.configuration.get(key),
        ],
      ),
    );
    return {
      type: definition.type,
      parameters: Object.fromEntries(parameters),
    };
  }

  async getPromotions(): Promise<readonly Promotion[]> {
    const promotions = await this.configuration.getPromotions();
    return promotions.map((promotion) =>
      new Promotion({
        id: promotion.id,
        billerId: promotion.billerId,
        startDate: dateKey(promotion.startDate),
        endDate: dateKey(promotion.endDate),
      }),
    );
  }

  getTimeZone(): Promise<string> {
    return this.configuration.get(CONFIGURATION_KEYS.system.timeZone);
  }
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}
