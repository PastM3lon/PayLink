import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { HealthController } from "./health/health.controller";
import { FeesModule } from "./fees/fees.module";
import { PrismaModule } from "./prisma/prisma.module";
import { AccountsWalletModule } from "./modules/accounts-wallet";
import { FraudModule } from "./modules/fraud";
import { DomainExceptionFilter } from "./shared/domain-exception.filter";
import { AccountContext } from "./shared/auth/account-context.guard";
import { NotificationsModule } from "./modules/notifications";
import { PaymentEventsModule } from "./shared/payment-events.module";

@Module({
  imports: [PrismaModule, AccountsWalletModule, FraudModule, PaymentEventsModule, NotificationsModule, FeesModule],
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AccountsWalletModule } from './modules/accounts-wallet';
import { FraudModule } from './modules/fraud';
import { DomainExceptionFilter } from './shared/domain-exception.filter';
import { AccountContext } from './shared/auth/account-context.guard';
import { NotificationsModule } from './modules/notifications';
import { PaymentEventsModule } from './shared/payment-events.module';
import { PaymentProcessingModule } from './modules/payment-processing';

@Module({
  imports: [
    PrismaModule,
    AccountsWalletModule,
    FraudModule,
    PaymentProcessingModule,
    PaymentEventsModule,
    NotificationsModule,
  ],
  controllers: [HealthController],

  providers: [
    { provide: APP_FILTER, useClass: DomainExceptionFilter },
    { provide: APP_GUARD, useClass: AccountContext },
  ],
})
export class AppModule {}
