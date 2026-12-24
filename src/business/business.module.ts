import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BusinessController } from './business.controller';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [AuthModule],
  controllers: [BusinessController],
  providers: [ScheduleService],
  exports: [ScheduleService],
})
export class BusinessModule {}
