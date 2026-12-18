import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../configuration';
import { PaymentProcessingModule } from '../payment-processing';
import { PrismaModule } from '../../prisma/prisma.module';
import { AquaCoAdapter } from './aquaco.adapter';
import { BillerAdapterFactory } from './biller-adapter.factory';
import { BillerIntegration } from './biller-integration.service';
import { ElectroCoAdapter } from './electroco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';
import { TopUpNetCallbackController } from './topupnet-callback.controller';
import { TopUpNetCallbackService } from './topupnet-callback.service';

@Module({
  imports: [ConfigurationModule, PaymentProcessingModule, PrismaModule],
  providers: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    BillerAdapterFactory,
    BillerIntegration,
    TopUpNetCallbackService,
  ],
  controllers: [TopUpNetCallbackController],
  exports: [
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    BillerAdapterFactory,
    BillerIntegration,
    TopUpNetCallbackService,
  ],
})
export class BillerIntegrationModule {}
