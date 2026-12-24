import { Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtGuard, getActor } from '../auth/jwt.guard';
import { BookingService } from './booking.service';

// Кабинет клиента (ТЗ п.4): все свои записи по всем бизнесам + отмена.
@UseGuards(JwtGuard)
@Controller('bookings')
export class BookingsController {
  constructor(private readonly booking: BookingService) {}

  @Get('me')
  me(@Req() req: Request) {
    const actor = getActor(req);
    return this.booking.myBookings(actor.userId);
  }

  @Post(':id/cancel')
  cancel(@Req() req: Request, @Param('id') bookingId: string) {
    const actor = getActor(req);
    return this.booking.cancel(actor.userId, bookingId);
  }
}
