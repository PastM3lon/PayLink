import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { WalletService } from './modules/accounts-wallet/wallet.service';

@Module({
  imports: [PrismaModule],
  controllers: [HealthController],
  providers: [WalletService],
})
export class AppModule {}
