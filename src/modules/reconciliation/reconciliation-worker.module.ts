import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationsModule } from '../notifications';
import { PaymentProcessingModule } from '../payment-processing';
import { RECONCILIATION_CORE_PROVIDERS } from './reconciliation.module';
import { ReconciliationRunner } from './reconciliation.runner';
import { SettlementFileIntake } from './settlement-file.intake';

/**
 * Module of the nightly reconciliation worker (own container). It imports
 * NotificationsModule so that a payment completed or refunded from a
 * settlement file sends the customer the same SMS as any other payment.
 */
@Module({
  imports: [PrismaModule, PaymentProcessingModule, NotificationsModule],
  providers: [
    ...RECONCILIATION_CORE_PROVIDERS,
    SettlementFileIntake,
    ReconciliationRunner,
  ],
})
export class ReconciliationWorkerModule {}
