import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../configuration';
import { PrismaModule } from '../../prisma/prisma.module';
import { BILLER_GATEWAY } from '../payment-processing/biller-gateway';
import { AquaCoAdapter } from './aquaco.adapter';
import { BillerAdapterFactory } from './biller-adapter.factory';
import { BillerGatewayAdapter } from './biller-gateway.adapter';
import { BillerIntegration } from './biller-integration.service';
import { ElectroCoAdapter } from './electroco.adapter';
import { GasCoAdapter } from './gasco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';

@Module({
  imports: [ConfigurationModule, PrismaModule],
  providers: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    GasCoAdapter,
    BillerAdapterFactory,
    BillerIntegration,
    BillerGatewayAdapter,
    { provide: BILLER_GATEWAY, useExisting: BillerGatewayAdapter },
  ],
  exports: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    GasCoAdapter,
    BillerAdapterFactory,
    BillerIntegration,
    BILLER_GATEWAY,
  ],
})
export class BillerIntegrationModule {}
