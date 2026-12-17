import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../modules/configuration';
import { FEE_CONFIGURATION, FeeCalculator } from './fee-calculator';
import { ConfigurationFeeConfiguration } from './configuration-fee-configuration';

@Module({
  imports: [ConfigurationModule],
  providers: [
    FeeCalculator,
    {
      provide: FEE_CONFIGURATION,
      useClass: ConfigurationFeeConfiguration,
    },
  ],
  exports: [FeeCalculator],
})
export class FeesModule {}
