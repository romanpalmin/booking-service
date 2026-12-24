import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { WebhookService } from '../webhook/webhook.service';
import { normalizePhoneShared } from './phone';

export interface SlotView {
  id: string;
  startsAt: Date;
  endsAt: Date;
  format: 'INDIVIDUAL' | 'GROUP';
  capacity: number;
  booked: number;
  available: number;
}

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly webhook: WebhookService,
  ) {}

  // Публичное расписание по ссылке: будущие актуальные слоты + занятость.
  async listSlots(publicSlug: string): Promise<SlotView[]> {
    const business = await this.prisma.business.findUnique({ where: { publicSlug } });
    if (!business) throw new NotFoundException('Календарь не найден');

    const slots = await this.prisma.slot.findMany({
      where: { businessId: business.id, isCurrent: true, startsAt: { gt: new Date() } },
      orderBy: { startsAt: 'asc' },
      include: { _count: { select: { bookings: { where: { status: 'ACTIVE' } } } } },
    });

    return slots.map((s) => ({
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      format: s.format,
      capacity: s.capacity,
      booked: s._count.bookings,
      available: s.capacity - s._count.bookings,
    }));
  }

  // Запись клиента. Ядро задания: исключить превышение вместимости при гонке.
  // Транзакция: блокировка строки слота (SELECT ... FOR UPDATE) → подсчёт активных
  // → вставка. Два параллельных запроса сериализуются на блокировке строки слота.
  async book(
    publicSlug: string,
    input: { slotId: string; firstName: string; lastName: string; phone: string; code: string },
  ) {
    // Подтверждение телефона — тот же механизм, что и во входе (challenge с TTL
    // и одноразовостью). Проверяем БЕЗ гашения: код должен выжить, если запись
    // отбита (мест нет / время прошло) — иначе UX ломался после первого отказа.
    // Гашение — после успешной вставки (см. конец транзакции).
    const phone = normalizePhoneShared(input.phone);
    await this.auth.verifyCode(phone, input.code, false);
    const slotId = input.slotId;
    if (!slotId) throw new BadRequestException('Не указан слот');

    const business = await this.prisma.business.findUnique({ where: { publicSlug } });
    if (!business) throw new NotFoundException('Календарь не найден');

    const result = await this.prisma.$transaction(async (tx) => {
      // Блокировка строки слота: второй параллельный запрос ждёт здесь до коммита первого
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Slot" WHERE "id" = ${slotId} AND "businessId" = ${business.id} FOR UPDATE
      `;
      if (locked.length === 0) throw new NotFoundException('Слот не найден');

      const slot = await tx.slot.findUnique({
        where: { id: slotId },
        include: { _count: { select: { bookings: { where: { status: 'ACTIVE' } } } } },
      });
      if (!slot || !slot.isCurrent) throw new ConflictException('Слот больше недоступен');
      if (slot.startsAt.getTime() <= Date.now()) {
        throw new ConflictException('Время уже прошло');
      }

      const activeCount = slot._count.bookings;
      if (activeCount >= slot.capacity) {
        throw new ConflictException('Мест не осталось');
      }

      // Клиент — тот же User. Имя дозаполняется только при пустом профиле
      // (решение блока 2), существующее имя не перезаписывается.
      const existingUser = await tx.user.findUnique({ where: { phone } });
      const client =
        existingUser ??
        (await tx.user.create({
          data: { phone, firstName: input.firstName, lastName: input.lastName },
        }));
      let profile = client;
      if (
        existingUser &&
        (existingUser.firstName === '' || existingUser.lastName === '')
      ) {
        profile = await tx.user.update({
          where: { id: existingUser.id },
          data: {
            firstName: existingUser.firstName === '' ? input.firstName : existingUser.firstName,
            lastName: existingUser.lastName === '' ? input.lastName : existingUser.lastName,
          },
        });
      }

      // Повторная запись того же клиента на тот же слот — отказ (иначе двойной клик = двойная бронь)
      const existing = await tx.booking.findFirst({
        where: { slotId, clientId: client.id, status: 'ACTIVE' },
      });
      if (existing) {
        throw new ConflictException('Вы уже записаны на это время');
      }

      const booking = await tx.booking.create({
        data: { slotId, clientId: client.id, status: 'ACTIVE' },
      });
      // Гасим код только при успешной вставке (одноразовость на успехе)
      await this.auth.verifyCode(phone, input.code, true);
      return { bookingId: booking.id, slotId, businessId: business.id, client: profile, startsAt: slot.startsAt, endsAt: slot.endsAt };
    });

    // Вебхук СТРОГО после коммита транзакции: enqueue пишет в другое соединение,
    // и до коммита строка Booking для него не существует (FK P2003 — событие
    // молча терялось при нагрузке, найдено ревьюером блока 6).
    void this.webhook
      .enqueue(result.bookingId, 'booking.created', {
        bookingId: result.bookingId,
        slotId: result.slotId,
        businessId: result.businessId,
        client: {
          firstName: result.client.firstName,
          lastName: result.client.lastName,
          phone,
        },
        startsAt: result.startsAt.toISOString(),
        endsAt: result.endsAt.toISOString(),
      })
      .catch((e) => this.logger.error(`webhook enqueue после брони ${result.bookingId}: ${e instanceof Error ? e.message : e}`));
    return { bookingId: result.bookingId, startsAt: result.startsAt, endsAt: result.endsAt };
  }

  // Отмена клиентом: мягкая (статус), место освобождается (счёт по ACTIVE).
  // updateMany с условием ACTIVE: две одновременные отмены не перезапишут cancelledAt.
  async cancel(userId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || booking.clientId !== userId) {
      throw new NotFoundException('Запись не найдена');
    }
    const res = await this.prisma.booking.updateMany({
      where: { id: bookingId, status: 'ACTIVE' },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    if (res.count === 0) {
      throw new ConflictException('Запись уже отменена');
    }
    const updated = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    void this.webhook
      .enqueue(bookingId, 'booking.cancelled', {
        bookingId,
        slotId: booking.slotId,
        cancelledAt: updated?.cancelledAt?.toISOString() ?? null,
      })
      .catch((e) => this.logger.error(`webhook enqueue после отмены ${bookingId}: ${e instanceof Error ? e.message : e}`));
    return updated;
  }

  // Кабинет: все записи клиента по всем бизнесам (ТЗ п.4)
  async myBookings(userId: string) {
    return this.prisma.booking.findMany({
      where: { clientId: userId },
      orderBy: { createdAt: 'desc' },
      include: {
        slot: {
          include: {
            business: { select: { id: true, name: true, publicSlug: true } },
          },
        },
      },
    });
  }
}
