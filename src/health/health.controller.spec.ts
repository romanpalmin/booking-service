import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { PrismaService } from '../prisma/prisma.service';

describe('HealthController', () => {
  it('возвращает status ok при живой базе', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]) } }],
    }).compile();

    const controller = moduleRef.get(HealthController);
    await expect(controller.health()).resolves.toEqual({ status: 'ok' });
  });

  it('отдаёт 503, когда база недоступна', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { $queryRaw: jest.fn().mockRejectedValue(new Error('db down')) } }],
    }).compile();

    const controller = moduleRef.get(HealthController);
    await expect(controller.health()).rejects.toMatchObject({ status: 503 });
  });
});
