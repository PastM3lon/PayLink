import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureOpenApi } from './openapi';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureOpenApi(app);
  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`PayLink is running on port ${port}`);
}

void bootstrap();
