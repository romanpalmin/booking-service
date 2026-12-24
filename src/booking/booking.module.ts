import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingService } from './booking.service';
import { PublicController } from './public.controller';
import { BookingsController } from './bookings.controller';

@Module({
  imports: [AuthModule],
  controllers: [PublicController, BookingsController],
  providers: [BookingService],
})
export class BookingModule {}
