import { Module } from '@nestjs/common';
import { AccountsWalletModule } from '../accounts-wallet';
import { FraudModule } from '../fraud';
import { PrismaModule } from '../../prisma/prisma.module';
import { PaymentFraudHoldService } from './payment-fraud-hold.service';

@Module({
  imports: [AccountsWalletModule, FraudModule, PrismaModule],
  providers: [PaymentFraudHoldService],
  exports: [PaymentFraudHoldService],
})
export class PaymentProcessingModule {}
