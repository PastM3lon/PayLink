import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { HealthController } from "./health/health.controller";
import { FeesModule } from "./modules/fees/fees.module";
import { PrismaModule } from "./prisma/prisma.module";
import { AccountsWalletModule } from "./modules/accounts-wallet";
import { BillerCatalogModule } from "./modules/biller-catalog";
import {
  BillerIntegrationModule,
  TopUpNetCallbackModule,
} from "./modules/biller-integration";
import { FraudModule } from "./modules/fraud";
import { PaymentProcessingModule } from "./modules/payment-processing";
import { NotificationsModule } from "./modules/notifications";
import { ReconciliationModule } from "./modules/reconciliation";
import { PaymentEventsModule } from "./shared/payment-events.module";
import { DomainExceptionFilter } from "./shared/domain-exception.filter";
import { AccountContext } from "./shared/auth/account-context.guard";

@Module({
  imports: [
    PrismaModule,
    AccountsWalletModule,
    BillerCatalogModule,
    BillerIntegrationModule,
    TopUpNetCallbackModule,
    FraudModule,
    PaymentProcessingModule,
    PaymentEventsModule,
    NotificationsModule,
    FeesModule,
    ReconciliationModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: DomainExceptionFilter },
    { provide: APP_GUARD, useClass: AccountContext },
  ],
})
export class AppModule {}
