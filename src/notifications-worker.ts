import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NotificationsWorkerModule } from './modules/notifications/notifications-worker.module';

/** Entry point of the notifications worker container. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(
    NotificationsWorkerModule,
  );
  app.enableShutdownHooks();
  console.log('PayLink notifications worker is running');
}

void bootstrap();
