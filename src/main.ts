import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.setGlobalPrefix('api'); // nginx проксирует /api/ — префикс задаётся один раз здесь
  app.enableShutdownHooks();
  const port = Number(process.env.PORT) || 3230;
  await app.listen(port);
  console.log(`booking-service listening on :${port}`);
}
void bootstrap();
