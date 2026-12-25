import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Business (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const adminPhone = '79005550001';
  const adminPhone2 = '79005550002';
  let tokenA: string;
  let tokenB: string;
  let slugA: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    tokenA = await login(app, adminPhone);
    tokenB = await login(app, adminPhone2);
  });

  async function login(app: INestApplication, phone: string): Promise<string> {
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone });
    const res = await request(app.getHttpServer()).post('/api/auth/verify').send({ phone, code: '0000' });
    return res.body.accessToken;
  }

  afterAll(async () => {
    // Чистим по владельцам, не по телефонам: каскад на владельцев.
    // Порядок важен: брони (свои клиенты И брони на слоты бизнеса — у моего
    // клиента брони с обеих сторон) → слоты → шаблон → бизнес → пользователи.
    // Сирота-бронь на слоте блокировала slot.deleteMany → бизнес оставался →
    // следующий прогон падал на register 409.
    const users = await prisma.user.findMany({
      where: { phone: { in: [adminPhone, adminPhone2, '79005550009'] } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.webhookDelivery.deleteMany({
        where: { booking: { OR: [{ clientId: { in: ids } }, { slot: { business: { ownerId: { in: ids } } } }] } },
      });
      await prisma.booking.deleteMany({
        where: { OR: [{ clientId: { in: ids } }, { slot: { business: { ownerId: { in: ids } } } }] },
      });
      await prisma.slot.deleteMany({ where: { business: { ownerId: { in: ids } } } });
      await prisma.scheduleTemplate.deleteMany({ where: { business: { ownerId: { in: ids } } } });
      await prisma.business.deleteMany({ where: { ownerId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app.close();
  });

  it('полный сценарий админа: регистрация → slug → шаблон → материализация → изоляция', async () => {
    // 1. Регистрация бизнеса A
    const reg = await request(app.getHttpServer())
      .post('/api/business/register')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Студия А' });
    expect(reg.status).toBe(201);
    slugA = reg.body.publicSlug;
    expect(slugA).toMatch(/^[23456789a-km-z]{8}$/);

    // 2. Повторная регистрация → 409
    const dup = await request(app.getHttpServer())
      .post('/api/business/register')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(dup.status).toBe(409);

    // 3. Шаблон без бизнеса (пользователь B) → 403
    const noBiz = await request(app.getHttpServer())
      .put('/api/business/schedule')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ days: [] });
    expect(noBiz.status).toBe(403);

    // 4. Настройка расписания: вторник 10:00–12:00 GROUP cap 5
    const set = await request(app.getHttpServer())
      .put('/api/business/schedule')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ days: [{ weekday: 2, startMinutes: 600, endMinutes: 720, format: 'GROUP', capacity: 5 }] });
    expect(set.status).toBe(200);
    expect(set.body.materialized).toBeGreaterThanOrEqual(8);

    // 5. Чтение шаблона
    const read = await request(app.getHttpServer())
      .get('/api/business/schedule')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(read.status).toBe(200);
    expect(read.body).toHaveLength(1);
    expect(read.body[0]).toMatchObject({ weekday: 2, capacity: 5 });

    // 6. Изоляция: админ B (без бизнеса) не видит шаблон A
    const foreign = await request(app.getHttpServer())
      .get('/api/business/schedule')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(foreign.status).toBe(403);

    // 7. В базе реально materialized слотов, все вторники, будущее, isCurrent
    const slots = await prisma.slot.findMany({ where: { business: { publicSlug: slugA } } });
    expect(slots.length).toBe(set.body.materialized);
    for (const s of slots) {
      expect(s.isCurrent).toBe(true);
      expect(s.startsAt.getTime()).toBeGreaterThan(Date.now());
      expect(s.capacity).toBe(5);
      expect(s.endsAt.getTime() - s.startsAt.getTime()).toBe(3600000);
    }
  });

  // «Кто записан»: владелец видит записи только своего бизнеса (запрос Романа
  // после смотнин; дыра здесь была бы утечкой персональных данных)
  it('GET /business/bookings — изоляция: свои записи видны, чужие нет; без бизнеса 403', async () => {
    // Админ A настраивает расписание и получает публичный слот
    const days = [{ weekday: 3, startMinutes: 600, endMinutes: 660, format: 'INDIVIDUAL', capacity: 1 }];
    const set = await request(app.getHttpServer())
      .put('/api/business/schedule')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ days });
    expect(set.status).toBe(200);
    const businessA = await prisma.business.findUnique({ where: { publicSlug: slugA } });
    const slot = await prisma.slot.findFirst({ where: { businessId: businessA!.id, isCurrent: true } });

    // Клиент записывается к A
    const clientPhone = '79005550009';
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: clientPhone });
    const book = await request(app.getHttpServer())
      .post(`/api/public/b/${slugA}/book`)
      .send({ slotId: slot!.id, firstName: 'Виден', lastName: 'ТолькоА', phone: clientPhone, code: '0000' });
    expect(book.status).toBe(201);

    // A видит запись с данными клиента
    const listA = await request(app.getHttpServer())
      .get('/api/business/bookings')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listA.status).toBe(200);
    const mine = listA.body.filter((b: { client: { phone: string } }) => b.client.phone === clientPhone);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      status: 'ACTIVE',
      client: { firstName: 'Виден', lastName: 'ТолькоА', phone: clientPhone },
      slot: { booked: 1, capacity: 1 },
    });
    // 403 без бизнеса у B
    const foreign = await request(app.getHttpServer())
      .get('/api/business/bookings')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(foreign.status).toBe(403);
  });
});
