import { Module } from '@nestjs/common';
import { FEE_CONFIGURATION, FeeCalculator } from './fee-calculator';
import { JsonFeeConfiguration } from './json-fee-configuration';

@Module({
  providers: [
    FeeCalculator,
    {
      provide: FEE_CONFIGURATION,
      useFactory: () => new JsonFeeConfiguration(),
    },
  ],
  exports: [FeeCalculator],
})
export class FeesModule {}
