import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ACCOUNT_UPGRADE_SERVICE } from '../../shared/auth/account-upgrade';
import { AuditModule } from '../audit';
import { ConfigurationModule } from '../configuration';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { LedgerRepository } from './ledger.repository';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';

@Module({
  imports: [PrismaModule, AuditModule, ConfigurationModule],
  controllers: [AccountController, WalletController],
  providers: [
    AccountService,
    { provide: ACCOUNT_UPGRADE_SERVICE, useExisting: AccountService },
    LedgerRepository,
    WalletService,
  ],
  exports: [AccountService, WalletService, ACCOUNT_UPGRADE_SERVICE],
})
export class AccountsWalletModule {}
