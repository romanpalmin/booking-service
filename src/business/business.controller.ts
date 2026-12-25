import { Body, Controller, ForbiddenException, Get, NotFoundException, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtGuard, getActor } from '../auth/jwt.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ScheduleService } from './schedule.service';
import { RegisterBusinessDto, SetScheduleDto } from './dto';

// Все эндпоинты — только для админа: businessId берётся из guard'а (БД по userId),
// из тела запроса не приходит никогда (инвариант изоляции).
@UseGuards(JwtGuard)
@Controller('business')
export class BusinessController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schedule: ScheduleService,
  ) {}

  @Post('register')
  register(@Req() req: Request, @Body() dto: RegisterBusinessDto) {
    const actor = getActor(req);
    return this.schedule.registerBusiness(actor.userId, dto.name);
  }

  @Get('me')
  async me(@Req() req: Request) {
    const actor = getActor(req);
    const business = await this.prisma.business.findUnique({
      where: { ownerId: actor.userId },
      include: { templates: { orderBy: { weekday: 'asc' } } },
    });
    // Согласованно с schedule: «нет бизнеса» — 404, а не 200 с null
    if (!business) throw new NotFoundException('Бизнес не зарегистрирован');
    return business;
  }

  @Put('schedule')
  setSchedule(@Req() req: Request, @Body() dto: SetScheduleDto) {
    const actor = getActor(req);
    this.assertBusiness(actor.businessId);
    return this.schedule.setSchedule(actor.businessId, dto.days);
  }

  @Get('schedule')
  getSchedule(@Req() req: Request) {
    const actor = getActor(req);
    this.assertBusiness(actor.businessId);
    return this.schedule.getSchedule(actor.businessId);
  }

  // Кто и когда записан в мой календарь (ТЗ п.3: владелец видит записи своего
  // бизнеса). Клиентские имена/телефон — бизнес-данные владельца, отдаём целиком.
  // booked — занятость слота (ACTIVE), чтобы владелец видел заполненность группы;
  // считается на бэкенде одним запросом, а не эвристикой на фронте.
  @Get('bookings')
  async bookings(@Req() req: Request) {
    const actor = getActor(req);
    this.assertBusiness(actor.businessId);
    const rows = await this.prisma.booking.findMany({
      where: { slot: { businessId: actor.businessId } },
      orderBy: [{ slot: { startsAt: 'asc' } }, { createdAt: 'asc' }],
      include: {
        client: { select: { firstName: true, lastName: true, phone: true } },
        slot: {
          select: {
            startsAt: true,
            endsAt: true,
            format: true,
            capacity: true,
            _count: { select: { bookings: { where: { status: 'ACTIVE' } } } },
          },
        },
      },
    });
    return rows.map(({ slot, ...b }) => ({
      ...b,
      slot: { startsAt: slot.startsAt, endsAt: slot.endsAt, format: slot.format, capacity: slot.capacity, booked: slot._count.bookings },
    }));
  }

  private assertBusiness(businessId: string | null): asserts businessId is string {
    if (!businessId) {
      throw new ForbiddenException('Нет бизнеса: сначала регистрация');
    }
  }
}
