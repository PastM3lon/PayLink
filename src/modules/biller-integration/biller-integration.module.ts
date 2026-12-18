import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../configuration';
import { AquaCoAdapter } from './aquaco.adapter';
import { BillerAdapterFactory } from './biller-adapter.factory';
import { BillerIntegration } from './biller-integration.service';
import { ElectroCoAdapter } from './electroco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';

@Module({
  imports: [ConfigurationModule],
  providers: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    BillerAdapterFactory,
    BillerIntegration,
  ],
  exports: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    BillerAdapterFactory,
    BillerIntegration,
  ],
})
export class BillerIntegrationModule {}
