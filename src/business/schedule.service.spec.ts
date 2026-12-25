import { BadRequestException, ConflictException } from '@nestjs/common';
import { ScheduleService, SLOT_HORIZON_DAYS } from './schedule.service';
import { PrismaService } from '../prisma/prisma.service';
import { generateSlug } from './slug';

// Фиксируем «сегодня»: материализация считается от текущей даты, без этого тесты —
// тайм-бомбы (сломались бы 30.12, когда первый вторник горизонта сместился).
const FIXED_NOW = new Date('2026-12-25T12:00:00+03:00');

describe('ScheduleService (unit, prisma mocked)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const makeService = () => {
    const prisma = {
      business: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) => ({ id: 'b1', ...data })),
      },
      scheduleTemplate: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      slot: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 10 }),
        count: jest.fn().mockResolvedValue(10),
      },
      $transaction: jest.fn((fn) => fn(prisma)),
      $executeRaw: jest.fn().mockResolvedValue(0),
    } as unknown as PrismaService;
    return { service: new ScheduleService(prisma), prisma };
  };

  describe('registerBusiness', () => {
    it('создаёт бизнес с уникальным slug', async () => {
      const { service, prisma } = makeService();
      const b = await service.registerBusiness('u1', 'Танцевальная студия');
      expect(b).toMatchObject({ ownerId: 'u1', name: 'Танцевальная студия' });
      expect((b as { publicSlug: string }).publicSlug).toMatch(/^[23456789a-km-z]{8}$/);
      expect(prisma.business.create).toHaveBeenCalledTimes(1);
    });

    it('второй бизнес у того же владельца → 409', async () => {
      const { service } = makeService();
      (service as unknown as { prisma: PrismaService }).prisma.business.findUnique =
        jest.fn().mockResolvedValue({ id: 'b1' });
      await expect(service.registerBusiness('u1')).rejects.toThrow(ConflictException);
    });
  });

  describe('setSchedule', () => {
    it('материализует слоты: понедельники в горизонте 30 дней, по 60 минут', async () => {
      const { service, prisma } = makeService();
      await service.setSchedule('b1', [
        { weekday: 1, startMinutes: 600, endMinutes: 720, format: 'GROUP', capacity: 5 },
      ]);
      const rows = (prisma.slot.createMany as jest.Mock).mock.calls[0][0].data;
      // Понедельник 2026-12-28 — первый в горизонте; ожидаем 4-5 понедельников × 2 слота
      expect(rows.length).toBeGreaterThanOrEqual(8);
      expect(rows.length).toBeLessThanOrEqual(10);
      const now = Date.now();
      const horizon = now + (SLOT_HORIZON_DAYS + 1) * 24 * 60 * 60 * 1000;
      for (const row of rows) {
        expect(row.endsAt.getTime() - row.startsAt.getTime()).toBe(60 * 60 * 1000);
        expect(row.capacity).toBe(5);
        expect(row.format).toBe('GROUP');
        expect(row.startsAt.getTime()).toBeGreaterThan(now);
        expect(row.startsAt.getTime()).toBeLessThan(horizon);
        expect(row.startsAt.getUTCDay()).toBe(1); // понедельник
      }
    });

    it('АБСОЛЮТНОЕ время: 10:00 по Москве = 07:00 UTC независимо от TZ процесса', async () => {
      const { service, prisma } = makeService();
      // Вторник 2026-12-29: 10:00 MSK → 07:00 UTC
      await service.setSchedule('b1', [
        { weekday: 2, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 1 },
      ]);
      const rows = (prisma.slot.createMany as jest.Mock).mock.calls[0][0].data;
      const tue = rows.find((r: { startsAt: Date }) => r.startsAt.getUTCHours() === 7);
      expect(tue).toBeDefined();
      expect(tue.startsAt.toISOString()).toBe('2026-12-29T07:00:00.000Z');
      for (const row of rows) {
        expect(row.startsAt.getUTCHours()).toBe(7); // все слоты этого окна — 10:00 MSK
      }
    });

    it('погашение: гасится всё будущее без активных записей, без ограничения горизонтом', async () => {
      const { service, prisma } = makeService();
      await service.setSchedule('b1', [
        { weekday: 2, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 1 },
      ]);
      const where = (prisma.slot.updateMany as jest.Mock).mock.calls[0][0].where;
      expect(where.startsAt).toEqual({ gt: expect.any(Date) });
      expect(where.startsAt.lte).toBeUndefined(); // нет lte: horizon
      expect(where.bookings).toEqual({ none: { status: 'ACTIVE' } });
    });

    it('прошедшее время в текущем дне не материализуется', async () => {
      const { service, prisma } = makeService();
      // Фиксированное «сейчас» 25.12 12:00 MSK — пятница. Сегодняшние утренние слоты (00:00–10:00)
      // прошли; но «прошедшее окно» на СЛЕДУЮЩИХ пятницах материализуется — это корректно.
      await service.setSchedule('b1', [
        { weekday: 5, startMinutes: 0, endMinutes: 600, format: 'INDIVIDUAL', capacity: 1 }, // 00:00–10:00
      ]);
      const rows = (prisma.slot.createMany as jest.Mock).mock.calls[0][0].data;
      // Сегодняшнего (25.12) утра нет; первая пятница — 01.01.2027 00:00 MSK
      expect(rows.length).toBeGreaterThanOrEqual(4); // 4 будущие пятницы × 10 слотов
      for (const row of rows) {
        expect(row.startsAt.getTime()).toBeGreaterThan(FIXED_NOW.getTime());
      }
      expect(rows[0].startsAt.toISOString()).toBe('2026-12-31T21:00:00.000Z'); // = 01.01 00:00 MSK
      // Вечер пятницы: первый слот — СЕГОДНЯ 13:00 MSK
      await service.setSchedule('b1', [
        { weekday: 5, startMinutes: 780, endMinutes: 840, format: 'INDIVIDUAL', capacity: 1 }, // 13:00–14:00
      ]);
      const rows2 = (prisma.slot.createMany as jest.Mock).mock.calls[1][0].data;
      expect(rows2[0].startsAt.toISOString()).toBe('2026-12-25T10:00:00.000Z'); // 13:00 MSK сегодня
    });

    it('дубликат weekday → 400', async () => {
      const { service } = makeService();
      await expect(
        service.setSchedule('b1', [
          { weekday: 1, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 1 },
          { weekday: 1, startMinutes: 700, endMinutes: 760, format: 'INDIVIDUAL', capacity: 1 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('окно не кратно 60 → 400', async () => {
      const { service } = makeService();
      await expect(
        service.setSchedule('b1', [
          { weekday: 1, startMinutes: 600, endMinutes: 690, format: 'INDIVIDUAL', capacity: 1 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('окно наоборот → 400', async () => {
      const { service } = makeService();
      await expect(
        service.setSchedule('b1', [
          { weekday: 1, startMinutes: 720, endMinutes: 600, format: 'INDIVIDUAL', capacity: 1 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('INDIVIDUAL с capacity 3 → 400', async () => {
      const { service } = makeService();
      await expect(
        service.setSchedule('b1', [
          { weekday: 1, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 3 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('пересборка: сначала гасятся старые будущие слоты без активных записей', async () => {
      const { service, prisma } = makeService();
      await service.setSchedule('b1', [
        { weekday: 2, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 1 },
      ]);
      expect(prisma.slot.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ businessId: 'b1', isCurrent: true }),
          data: { isCurrent: false },
        }),
      );
      const where = (prisma.slot.updateMany as jest.Mock).mock.calls[0][0].where;
      expect(where.bookings).toEqual({ none: { status: 'ACTIVE' } });
    });
  });
});

describe('generateSlug', () => {
  it('алфавит без похожих символов', () => {
    expect(generateSlug(() => 0)).toBe('22222222');
    expect(generateSlug(() => 0.99999)).toBe('zzzzzzzz');
  });
});
