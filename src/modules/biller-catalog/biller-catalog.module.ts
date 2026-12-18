import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { BillerIntegrationModule } from '../biller-integration';
import { FeesModule } from '../fees';
import { BillerCatalogController } from './biller-catalog.controller';
import { BillerCatalogService } from './biller-catalog.service';
import { InquiryController } from './inquiry.controller';

@Module({
  imports: [PrismaModule, BillerIntegrationModule, FeesModule],
  controllers: [BillerCatalogController, InquiryController],
  providers: [BillerCatalogService],
  exports: [BillerCatalogService],
})
export class BillerCatalogModule {}
