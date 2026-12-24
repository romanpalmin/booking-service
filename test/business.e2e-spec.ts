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
    // Чистим по владельцам, не по телефонам: каскад на владельцев
    const users = await prisma.user.findMany({
      where: { phone: { in: [adminPhone, adminPhone2] } },
      select: { id: true },
    });
    for (const u of users) {
      await prisma.slot.deleteMany({ where: { business: { ownerId: u.id } } });
      await prisma.scheduleTemplate.deleteMany({ where: { business: { ownerId: u.id } } });
      await prisma.business.deleteMany({ where: { ownerId: u.id } });
      await prisma.user.delete({ where: { id: u.id } });
    }
    await prisma.user.deleteMany({ where: { phone: { in: [adminPhone, adminPhone2] } } });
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
});
