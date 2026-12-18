import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit';
import { BillerIntegrationModule } from '../biller-integration';
import { ConfigurationModule } from '../configuration';
import { FeesModule } from '../fees';
import { AdminBillerCatalogController } from './admin-biller-catalog.controller';
import { BillerAdminService } from './biller-admin.service';
import { BillerCatalogController } from './biller-catalog.controller';
import { BillerCatalogService } from './biller-catalog.service';
import { InquiryController } from './inquiry.controller';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    ConfigurationModule,
    BillerIntegrationModule,
    FeesModule,
  ],
  controllers: [
    BillerCatalogController,
    InquiryController,
    AdminBillerCatalogController,
  ],
  providers: [BillerCatalogService, BillerAdminService],
  exports: [BillerCatalogService, BillerAdminService],
})
export class BillerCatalogModule {}
