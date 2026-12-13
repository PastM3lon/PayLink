import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { AccountsWalletModule } from './modules/accounts-wallet';
import { FraudModule } from './modules/fraud';
import { DomainExceptionFilter } from './shared/domain-exception.filter';
import { AccountContext } from './shared/auth/account-context.guard';

@Module({
  imports: [PrismaModule, AccountsWalletModule, FraudModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: DomainExceptionFilter },
    { provide: APP_GUARD, useClass: AccountContext },
  ],
})
export class AppModule {}
