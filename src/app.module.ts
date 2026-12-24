import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { BusinessModule } from './business/business.module';
import { envSchema } from './env.validation';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (raw) => envSchema.parse(raw) as unknown as Record<string, string>,
    }),
    PrismaModule,
    AuthModule,
    BusinessModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
