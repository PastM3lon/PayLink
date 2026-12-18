import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PaymentProcessingModule } from '../payment-processing/payment-processing.module';
import { TopUpNetCallbackController } from './topupnet-callback.controller';
import { TopUpNetCallbackService } from './topupnet-callback.service';

@Module({
  imports: [PaymentProcessingModule, PrismaModule],
  providers: [TopUpNetCallbackService],
  controllers: [TopUpNetCallbackController],
  exports: [TopUpNetCallbackService],
})
export class TopUpNetCallbackModule {}
