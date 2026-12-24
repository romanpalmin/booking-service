import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { BookingService } from './booking.service';
import { BookDto } from './dto';

// Публичные эндпоинты календаря — без авторизации (чтение) и с подтверждением
// телефона кодом при записи (ТЗ п.3).
@Controller('public/b/:slug')
export class PublicController {
  constructor(private readonly booking: BookingService) {}

  @Get('slots')
  slots(@Param('slug') slug: string) {
    return this.booking.listSlots(slug);
  }

  @Post('book')
  book(@Param('slug') slug: string, @Body() dto: BookDto) {
    return this.booking.book(slug, dto);
  }
}
