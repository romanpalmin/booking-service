import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  const phone = '79001234567';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterAll(async () => {
    // e2e не должен мусорить в базе (особенно на стенде с демо-данными)
    const prisma = app.get(PrismaService);
    await prisma.user.deleteMany({ where: { phone: { in: ['79001234567', '79001112233'] } } });
    await app.close();
  });

  it('полный поток: request-code → verify → токен; защита без токена → 401', async () => {
    const req = await request(app.getHttpServer())
      .post('/api/auth/request-code')
      .send({ phone: `+7 (900) 123-45-67` });
    expect(req.status).toBe(201);
    expect(req.body).toEqual({ sent: true });

    const verify = await request(app.getHttpServer())
      .post('/api/auth/verify')
      .send({ phone, code: '0000' });
    expect(verify.status).toBe(201);
    expect(typeof verify.body.accessToken).toBe('string');

    // Токен реально проверяется guard'ом: /api/auth/me под ним отвечает, без него 401
    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${verify.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ phone });

    const noToken = await request(app.getHttpServer()).get('/api/auth/me');
    expect(noToken.status).toBe(401);
  });

  it('неверный код → 401', async () => {
    await request(app.getHttpServer()).post('/api/auth/request-code').send({ phone });
    const res = await request(app.getHttpServer()).post('/api/auth/verify').send({ phone, code: '9999' });
    expect(res.status).toBe(401);
  });
});
