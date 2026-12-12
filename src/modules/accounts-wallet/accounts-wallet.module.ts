import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { WalletService } from './wallet.service';

@Module({
  imports: [PrismaModule],
  controllers: [AccountController],
  providers: [AccountService, WalletService],
  exports: [AccountService, WalletService],
})
export class AccountsWalletModule {}
