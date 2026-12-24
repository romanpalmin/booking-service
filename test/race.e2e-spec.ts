import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

// Ядро ТЗ: «Система должна исключать превышение установленного количества участников».
// N параллельных записей на слот с capacity=1 → ровно одна успешна, остальные 409.
describe('Booking race (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let slug: string;
  let slotId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);

    // Предохранитель: обрыв прошлого прогона оставляет мусор, afterAll не сработал.
    // Порядок важен: брони ссылаются на слоты БИЗНЕСА админа, а клиент — не владелец.
    const staleUsers = await prisma.user.findMany({
      where: { phone: { startsWith: '7900999' } },
      select: { id: true },
    });
    const staleIds = staleUsers.map((u) => u.id);
    if (staleIds.length > 0) {
      await prisma.webhookDelivery.deleteMany({
        where: { OR: [{ booking: { clientId: { in: staleIds } } }, { booking: { slot: { business: { ownerId: { in: staleIds } } } } }] },
      });
      await prisma.booking.deleteMany({
        where: { OR: [{ clientId: { in: staleIds } }, { slot: { business: { ownerId: { in: staleIds } } } }] },
      });
      await prisma.slot.deleteMany({ where: { business: { ownerId: { in: staleIds } } } });
      await prisma.scheduleTemplate.deleteMany({ where: { business: { ownerId: { in: staleIds } } } });
      await prisma.business.deleteMany({ where: { ownerId: { in: staleIds } } });
      await prisma.user.deleteMany({ where: { id: { in: staleIds } } });
    }

    // Фикстура: админ + бизнес + индивидуальный слот на завтра 10:00 MSK
    const adminPhone = '79009990001';
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: adminPhone });
    const t = await request(app.getHttpServer())
      .post('/api/auth/verify')
      .send({ phone: adminPhone, code: '0000' });
    const token = t.body.accessToken;
    const reg = await request(app.getHttpServer())
      .post('/api/business/register')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Гонка-студия' });
    slug = reg.body.publicSlug;

    // Прямая вставка слота на завтра (не через шаблон — иначе окно может не попасть)
    const admin = await prisma.user.findUnique({ where: { phone: adminPhone } });
    const business = await prisma.business.findUnique({ where: { ownerId: admin!.id } });
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    const slot = await prisma.slot.create({
      data: {
        businessId: business!.id,
        startsAt: tomorrow,
        endsAt: new Date(tomorrow.getTime() + 3600 * 1000),
        format: 'INDIVIDUAL',
        capacity: 1,
      },
    });
    slotId = slot.id;
  });

  afterAll(async () => {
    // Тот же порядок, что и в beforeAll: брони (клиентские и на слоты бизнеса) → слоты → бизнес → пользователи
    const users = await prisma.user.findMany({
      where: { phone: { startsWith: '7900999' } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.webhookDelivery.deleteMany({
        where: { OR: [{ booking: { clientId: { in: ids } } }, { booking: { slot: { business: { ownerId: { in: ids } } } } }] },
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

  // Клиент получает код и записывается: теперь book требует реальный challenge
  const bookWithCode = async (phone: string, firstName: string, slot: string): Promise<number> => {
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone });
    return request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId: slot, firstName, lastName: 'Тест', phone, code: '0000' })
      .then((r) => r.status);
  };

  it('5 параллельных записей на место с capacity=1 → ровно одна 201, остальные 409, в базе 1 бронь', async () => {
    const phones = ['79009990010', '79009990011', '79009990012', '79009990013', '79009990014'];
    // Все получают коды до гонки (rate-limit 5/мин на номер — у каждого свой номер, ок)
    await Promise.all(phones.map((p) => request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: p })));
    const results = await Promise.all(
      phones.map((phone, i) =>
        request(app.getHttpServer())
          .post(`/api/public/b/${slug}/book`)
          .send({ slotId, firstName: `Клиент${i}`, lastName: 'Тест', phone, code: '0000' })
          .then((r) => r.status),
      ),
    );

    const created = results.filter((s) => s === 201).length;
    const conflicts = results.filter((s) => s === 409).length;
    expect(created).toBe(1);
    expect(conflicts).toBe(4);

    const active = await prisma.booking.count({ where: { slotId, status: 'ACTIVE' } });
    expect(active).toBe(1);
  });

  it('групповой слот capacity=3: ровно 3 из 6 проходят', async () => {
    const admin = await prisma.user.findUnique({ where: { phone: '79009990001' } });
    const business = await prisma.business.findUnique({ where: { ownerId: admin!.id } });
    const day = new Date(Date.now() + 48 * 3600 * 1000);
    day.setHours(12, 0, 0, 0);
    const slot = await prisma.slot.create({
      data: {
        businessId: business!.id,
        startsAt: day,
        endsAt: new Date(day.getTime() + 3600 * 1000),
        format: 'GROUP',
        capacity: 3,
      },
    });

    const phones = Array.from({ length: 6 }, (_, i) => `790099901${10 + i}`);
    await Promise.all(phones.map((p) => request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: p })));
    const results = await Promise.all(
      phones.map((phone, i) =>
        request(app.getHttpServer())
          .post(`/api/public/b/${slug}/book`)
          .send({ slotId: slot.id, firstName: `Г${i}`, lastName: 'Тест', phone, code: '0000' })
          .then((r) => r.status),
      ),
    );

    expect(results.filter((s) => s === 201).length).toBe(3);
    expect(results.filter((s) => s === 409).length).toBe(3);
    const active = await prisma.booking.count({ where: { slotId: slot.id, status: 'ACTIVE' } });
    expect(active).toBe(3);
  });

  it('повторная запись того же клиента на тот же слот → 409', async () => {
    // 79009990010 может и не быть победителем гонки — пробуем любого ещё не записанного
    const phones = ['79009990010', '79009990011', '79009990012', '79009990013', '79009990014'];
    const active = await prisma.booking.findFirst({ where: { slotId, status: 'ACTIVE' }, include: { client: true } });
    if (!active) return; // гонка не прошла бы
    const phone = active.client.phone;
    await expect(bookWithCode(phone, 'Дубль', slotId)).resolves.toBe(409);
  });

  it('неверный код → 400; прошедшее время → 409; отмена освобождает место; имя не перезаписывается', async () => {
    const bad = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId, firstName: 'X', lastName: 'Y', phone: '79009990015', code: '1111' });
    expect(bad.status).toBe(401); // challenge нет/неверный — тот же 401, что во входе

    // Код без запроса → 401 (подтверждение телефона настоящее)
    const noReq = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId, firstName: 'X', lastName: 'Y', phone: '79009990017', code: '0000' });
    expect(noReq.status).toBe(401);

    // Прошедший слот → 409 «Время уже прошло»
    const admin = await prisma.user.findUnique({ where: { phone: '79009990001' } });
    const business = await prisma.business.findUnique({ where: { ownerId: admin!.id } });
    const past = await prisma.slot.create({
      data: {
        businessId: business!.id,
        startsAt: new Date(Date.now() - 2 * 3600 * 1000),
        endsAt: new Date(Date.now() - 3600 * 1000),
        format: 'INDIVIDUAL',
        capacity: 1,
      },
    });
    const pastRes = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId: past.id, firstName: 'X', lastName: 'Y', phone: '79009990015', code: '0000' });
    // код 79009990015 не запрошен → 401; запрашиваем и пробуем снова
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: '79009990015' });
    const pastRes2 = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId: past.id, firstName: 'X', lastName: 'Y', phone: '79009990015', code: '0000' });
    expect(pastRes2.status).toBe(409);
    expect(pastRes2.body.message).toContain('прошло');

    // Самодостаточность: освобождаем единственное место, если его держит победитель гонки
    const activeBooking = await prisma.booking.findFirst({
      where: { slotId, status: 'ACTIVE' },
      include: { client: { select: { phone: true } } },
    });
    if (activeBooking) {
      const holderPhone = activeBooking.client.phone;
      await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: holderPhone });
      const ht = await request(app.getHttpServer())
        .post('/api/auth/verify')
        .send({ phone: holderPhone, code: '0000' });
      const cancelRes = await request(app.getHttpServer())
        .post(`/api/bookings/${activeBooking.id}/cancel`)
        .set('Authorization', `Bearer ${ht.body.accessToken}`);
      expect(cancelRes.status).toBe(201);
    }

    // Теперь место свободно — записываем «нашего» клиента
    const myPhone = '79009990020';
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: myPhone });
    const book = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId, firstName: 'Отменяющий', lastName: 'Тест', phone: myPhone, code: '0000' });
    expect(book.status).toBe(201);

    // код одноразовый: book его погасил — для входа нужен новый
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: myPhone });
    const t = await request(app.getHttpServer()).post('/api/auth/verify').send({ phone: myPhone, code: '0000' });
    const clientToken = t.body.accessToken;

    const mine = await request(app.getHttpServer())
      .get('/api/bookings/me')
      .set('Authorization', `Bearer ${clientToken}`);
    expect(mine.status).toBe(200);
    expect(mine.body).toHaveLength(1);

    const cancel = await request(app.getHttpServer())
      .post(`/api/bookings/${mine.body[0].id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(cancel.status).toBe(201);
    expect(cancel.body.status).toBe('CANCELLED');

    // Место освободилось: новый клиент записывается успешно
    const freedPhone = '79009990016';
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone: freedPhone });
    const freed = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId, firstName: 'Новый', lastName: 'Тест', phone: freedPhone, code: '0000' });
    expect(freed.status).toBe(201);

    // Повторная отмена уже отменённой → 409
    const again = await request(app.getHttpServer())
      .post(`/api/bookings/${mine.body[0].id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(again.status).toBe(409); // уже отменена
  });

  it('имя профиля не перезаписывается повторной записью с другим именем', async () => {
    const phone = '79009990021';
    // первый пользователь уже существует? Нет — новый. Первая запись создаёт профиль.
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone });
    const admin = await prisma.user.findUnique({ where: { phone: '79009990001' } });
    const business = await prisma.business.findUnique({ where: { ownerId: admin!.id } });
    const day = new Date(Date.now() + 72 * 3600 * 1000);
    day.setHours(14, 0, 0, 0);
    const slot = await prisma.slot.create({
      data: {
        businessId: business!.id,
        startsAt: day,
        endsAt: new Date(day.getTime() + 3600 * 1000),
        format: 'GROUP',
        capacity: 5,
      },
    });
    const first = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId: slot.id, firstName: 'Иван', lastName: 'Петров', phone, code: '0000' });
    expect(first.status).toBe(201);
    // вторая запись с другим именем на другой слот — имя в профиле остаётся «Иван»
    const day2 = new Date(Date.now() + 96 * 3600 * 1000);
    day2.setHours(14, 0, 0, 0);
    const slot2 = await prisma.slot.create({
      data: {
        businessId: business!.id,
        startsAt: day2,
        endsAt: new Date(day2.getTime() + 3600 * 1000),
        format: 'GROUP',
        capacity: 5,
      },
    });
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone });
    const second = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({ slotId: slot2.id, firstName: 'Ваня', lastName: 'П.', phone, code: '0000' });
    expect(second.status).toBe(201);
    const profile = await prisma.user.findUnique({ where: { phone } });
    expect(profile!.firstName).toBe('Иван');
    expect(profile!.lastName).toBe('Петров');
  });
});
