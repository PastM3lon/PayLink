import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { FeesModule } from './fees/fees.module';

@Module({
  controllers: [HealthController],
  imports: [FeesModule],
})
export class AppModule {}
