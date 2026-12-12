import { Injectable } from '@nestjs/common';
import { ConfigurationValue } from './configuration.types';

@Injectable()
export class ConfigurationService {
  /**
   * Returns a typed configuration value, if the key is configured.
   */
  get(_key: string): ConfigurationValue | undefined {
    void _key;
    throw new Error('Not implemented: ConfigurationService.get');
  }
}
