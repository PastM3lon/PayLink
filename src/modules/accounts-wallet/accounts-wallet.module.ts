import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { LedgerRepository } from './ledger.repository';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';

@Module({
  imports: [PrismaModule],
  controllers: [AccountController, WalletController],
  providers: [AccountService, LedgerRepository, WalletService],
  exports: [AccountService, WalletService],
})
export class AccountsWalletModule {}
