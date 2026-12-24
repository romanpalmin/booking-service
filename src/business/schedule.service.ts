import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { generateUniqueSlug } from './slug';
import type { DayScheduleDto } from './dto';

// Горизонт материализации слотов (решение в docs/decisions.md).
export const SLOT_HORIZON_DAYS = 30;
const MINUTE = 60 * 1000;
const SLOT_DURATION_MS = 60 * MINUTE;

// Конвенция проекта: всё в Europe/Moscow (Роман, 24.12). Локальные setHours/getDay
// зависят от TZ процесса — в контейнере (UTC) расписание уезжало бы на +3 часа
// (воспроизведено ревьюером). Арифметика ниже — только в московском смещении.
// Moscow = UTC+3 без перехода на летнее время, поэтому фиксированное смещение корректно.
const MOSCOW_OFFSET_MS = 3 * 60 * MINUTE;

/** «Полночь дня в Москве» как абсолютный момент времени. */
function moscowMidnight(utcMs: number): number {
  return Math.floor((utcMs + MOSCOW_OFFSET_MS) / 86400000) * 86400000 - MOSCOW_OFFSET_MS;
}

/** День недели (0=вс..6=сб) в Москве для момента utcMs. */
function moscowWeekday(utcMs: number): number {
  return new Date(moscowMidnight(utcMs) + MOSCOW_OFFSET_MS).getUTCDay();
}

@Injectable()
export class ScheduleService {
  constructor(private readonly prisma: PrismaService) {}

  async registerBusiness(userId: string, name?: string) {
    const existing = await this.prisma.business.findUnique({ where: { ownerId: userId } });
    if (existing) {
      throw new ConflictException('У пользователя уже есть бизнес');
    }
    const publicSlug = await generateUniqueSlug((slug) =>
      this.prisma.business.findUnique({ where: { publicSlug: slug } }).then((b) => b !== null),
    );
    // Гонка двух параллельных register: unique(ownerId) ловится как P2002 → 409
    try {
      return await this.prisma.business.create({ data: { ownerId: userId, name, publicSlug } });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('У пользователя уже есть бизнес');
      }
      throw error;
    }
  }

  async getSchedule(businessId: string) {
    return this.prisma.scheduleTemplate.findMany({
      where: { businessId },
      orderBy: { weekday: 'asc' },
    });
  }

  // Пересборка: шаблон недели заменяется целиком; слоты материализуются на 30 дней.
  // Слоты с активными записями не трогаем; погашаем (isCurrent=false) всё прочее будущее.
  // Адвизори-лок по бизнесу: два одновременных «Сохранить» сериализуются (иначе
  // Read Committed давал 500 на unique(businessId, weekday) — воспроизведено ревьюером).
  async setSchedule(businessId: string, days: DayScheduleDto[]) {
    this.validateWindows(days);

    const materialized = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${businessId}))`;

      // 1. Замена шаблона
      await tx.scheduleTemplate.deleteMany({ where: { businessId } });
      if (days.length > 0) {
        await tx.scheduleTemplate.createMany({
          data: days.map((d) => ({ ...d, businessId })),
        });
      }

      // 2. Точка отсчёта
      const now = new Date();

      // 3. Погасить все текущие будущие слоты, у которых НЕТ активных записей
      // (всё будущее, не только горизонт: иначе при сдвиге горизонта старые
      // далёкие слоты останутся «живыми» со снимком старого шаблона)
      await tx.slot.updateMany({
        where: {
          businessId,
          isCurrent: true,
          startsAt: { gt: now },
          bookings: { none: { status: 'ACTIVE' } },
        },
        data: { isCurrent: false },
      });

      // 4. Материализовать новые слоты из шаблона
      // (частичный unique-индекс: (businessId, startsAt) WHERE isCurrent —
      //  createMany со skipDuplicates опирается на ON CONFLICT, работает с ним)
      const rows: Array<{
        businessId: string;
        startsAt: Date;
        endsAt: Date;
        format: 'INDIVIDUAL' | 'GROUP';
        capacity: number;
      }> = [];
      // Горизонт — календарные 30 дней (устойчиво к DST; в Москве DST нет, но принцип общий)
      const horizonMs = moscowMidnight(now.getTime()) + (SLOT_HORIZON_DAYS + 1) * 86400000;
      const todayMidnight = moscowMidnight(now.getTime());
      const todayWeekday = moscowWeekday(now.getTime());
      for (const day of days) {
        // Первое вхождение weekday в горизонте
        const offset = (day.weekday - todayWeekday + 7) % 7;
        for (let occurrence = 0; occurrence < Math.ceil((SLOT_HORIZON_DAYS + 1) / 7) + 1; occurrence += 1) {
          const dayMidnight = todayMidnight + (offset + occurrence * 7) * 86400000;
          if (dayMidnight >= horizonMs) break;
          for (let m = day.startMinutes; m < day.endMinutes; m += 60) {
            const startsAtMs = dayMidnight + m * MINUTE;
            if (startsAtMs <= now.getTime()) continue;
            if (startsAtMs >= horizonMs) break;
            const endsAt = new Date(startsAtMs + SLOT_DURATION_MS);
            rows.push({
              businessId,
              startsAt: new Date(startsAtMs),
              endsAt,
              format: day.format,
              capacity: day.capacity,
            });
          }
        }
      }

      if (rows.length > 0) {
        await tx.slot.createMany({ data: rows, skipDuplicates: true });
      }
      return tx.slot.count({ where: { businessId, isCurrent: true, startsAt: { gt: now } } });
    });

    return { materialized };
  }

  private validateWindows(days: DayScheduleDto[]): void {
    const seen = new Set<number>();
    for (const day of days) {
      if (seen.has(day.weekday)) {
        throw new BadRequestException(`День недели ${day.weekday} указан дважды`);
      }
      seen.add(day.weekday);
      if (day.format === 'INDIVIDUAL' && day.capacity !== 1) {
        throw new BadRequestException('Индивидуальный формат — ёмкость ровно 1');
      }
      if (day.endMinutes <= day.startMinutes) {
        throw new BadRequestException('Конец дня должен быть позже начала');
      }
      if ((day.endMinutes - day.startMinutes) % 60 !== 0) {
        throw new BadRequestException('Длина окна кратна 60 минутам');
      }
    }
  }
}
