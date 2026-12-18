import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { UnknownRetryModule } from './modules/unknown-retry';

/** Entry point of the Unknown payment retry command/worker. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(UnknownRetryModule);
  app.enableShutdownHooks();
  console.log('PayLink unknown-retry worker is running');
}

void bootstrap();
