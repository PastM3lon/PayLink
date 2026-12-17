import { Module } from '@nestjs/common';
import { AccountsWalletModule } from '../accounts-wallet';
import { FraudModule } from '../fraud';
import { PrismaModule } from '../../prisma/prisma.module';
import { ConfigurationModule } from '../configuration';
import { FeesModule } from '../../fees/fees.module';
import { PaymentEventsModule } from '../../shared/payment-events.module';
import { PaymentFraudHoldService } from './payment-fraud-hold.service';
import { PaymentFlowService } from './payment-flow.service';
import { PaymentController } from './payment.controller';
import { AgentPaymentController } from './agent-payment.controller';
import { CommissionPolicy } from './commission-policy';
import {
  BILLER_GATEWAY,
  FakeBillerGateway,
} from './biller-gateway';

@Module({
  imports: [
    AccountsWalletModule,
    FraudModule,
    PrismaModule,
    ConfigurationModule,
    FeesModule,
    PaymentEventsModule,
  ],
  controllers: [PaymentController, AgentPaymentController],
  providers: [
    PaymentFraudHoldService,
    CommissionPolicy,
    PaymentFlowService,
    FakeBillerGateway,
    { provide: BILLER_GATEWAY, useExisting: FakeBillerGateway },
  ],
  exports: [PaymentFraudHoldService, PaymentFlowService],
})
export class PaymentProcessingModule {}
