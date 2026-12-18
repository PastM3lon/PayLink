import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import {
  BillerIntegrationModule,
  BillerStatusQueryAdapter,
} from '../biller-integration';
import {
  BILLER_STATUS_QUERY,
  PaymentProcessingModule,
} from '../payment-processing';
import { ConfigurationModule } from '../configuration';
import { UnknownRetryRunner } from './unknown-retry.runner';
import { UnknownRetryService } from './unknown-retry.service';

/**
 * Higher-level module: imports both domains but is not imported by either,
 * so the status-query port can be bound without a circular dependency.
 */
@Module({
  imports: [
    PrismaModule,
    ConfigurationModule,
    PaymentProcessingModule,
    BillerIntegrationModule,
  ],
  providers: [
    { provide: BILLER_STATUS_QUERY, useClass: BillerStatusQueryAdapter },
    UnknownRetryService,
    UnknownRetryRunner,
  ],
  exports: [UnknownRetryService],
})
export class UnknownRetryModule {}
