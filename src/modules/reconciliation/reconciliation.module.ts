import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit';
import { PaymentProcessingModule } from '../payment-processing';
import { PaymentFlowUnknownResolver } from './payment-flow-unknown.resolver';
import { PrismaPaymentSource } from './prisma-payment.source';
import { PrismaReconciliationStore } from './prisma-reconciliation.store';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationReportReader } from './reconciliation-report.reader';
import { ReconciliationService } from './reconciliation.service';

/** The service and the adapters behind its three ports. */
export const RECONCILIATION_CORE_PROVIDERS = [
  PrismaPaymentSource,
  PrismaReconciliationStore,
  PaymentFlowUnknownResolver,
  {
    provide: ReconciliationService,
    inject: [
      PrismaPaymentSource,
      PrismaReconciliationStore,
      PaymentFlowUnknownResolver,
    ],
    useFactory: (
      payments: PrismaPaymentSource,
      store: PrismaReconciliationStore,
      resolver: PaymentFlowUnknownResolver,
    ) => new ReconciliationService(payments, store, resolver),
  },
];

/**
 * API side of Reconciliation: upload a file by hand and open files and
 * reports (admin and support only). The nightly job lives in
 * ReconciliationWorkerModule, so the API process does not poll a folder.
 */
@Module({
  imports: [PrismaModule, AuditModule, PaymentProcessingModule],
  controllers: [ReconciliationController],
  providers: [...RECONCILIATION_CORE_PROVIDERS, ReconciliationReportReader],
  exports: [ReconciliationService],
})
export class ReconciliationModule {}
