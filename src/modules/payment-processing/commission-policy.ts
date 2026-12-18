import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DomainError } from '../../shared/domain-error';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';

@Injectable()
export class CommissionPolicy {
  constructor(private readonly configuration: ConfigurationService) {}

  async calculate(fee: Decimal): Promise<Decimal> {
    const rawShare = await this.configuration.get(
      CONFIGURATION_KEYS.agent.commissionSharePercent,
    );
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(rawShare)) {
      throw this.invalidShare();
    }

    const share = new Decimal(rawShare);
    if (share.greaterThan(100)) {
      throw this.invalidShare();
    }

    return fee
      .mul(share)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  private invalidShare(): DomainError {
    return new DomainError(
      'CONFIGURATION_INVALID_COMMISSION',
      'Agent commission share must be between 0 and 100 percent',
      HttpStatus.INTERNAL_SERVER_ERROR,
      { key: CONFIGURATION_KEYS.agent.commissionSharePercent },
    );
  }
}
