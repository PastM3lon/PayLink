import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ReconciliationWorkerModule } from './modules/reconciliation';

/** Entry point of the nightly reconciliation worker container. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(
    ReconciliationWorkerModule,
  );
  app.enableShutdownHooks();
  console.log('PayLink reconciliation worker is running');
}

void bootstrap();
