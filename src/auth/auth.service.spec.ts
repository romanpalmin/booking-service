import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import type { CodeSender } from './code-sender';
import { PrismaService } from '../prisma/prisma.service';

describe('AuthService', () => {
  const makeService = (user: Record<string, unknown> | null) => {
    const prisma = {
      user: {
        upsert: jest.fn().mockResolvedValue({ id: 'u1' }),
        findUnique: jest.fn().mockResolvedValue(user),
      },
    } as unknown as PrismaService;
    const jwt = { signAsync: jest.fn().mockResolvedValue('TOKEN') } as unknown as JwtService;
    const sent: Array<{ phone: string; code: string }> = [];
    const sender: CodeSender = {
      send: jest.fn(async (phone, code) => {
        sent.push({ phone, code });
      }),
    };
    const service = new AuthService(prisma, jwt, sender);
    return { service, prisma, jwt, sent };
  };

  it('канонизует формы одного номера к единому виду 7XXXXXXXXXX', () => {
    const { service } = makeService(null);
    expect(service.normalizePhone('+7 (912) 345-67-89')).toBe('79123456789');
    expect(service.normalizePhone('8 912 345 67 89')).toBe('79123456789');
    expect(service.normalizePhone('9123456789')).toBe('79123456789');
    expect(service.normalizePhone('79123456789')).toBe('79123456789');
  });

  it('отбрасывает не-российский формат и мусор как 400', () => {
    const { service } = makeService(null);
    expect(() => service.normalizePhone('123')).toThrow(BadRequestException);
    expect(() => service.normalizePhone('abcdefghijklmnop')).toThrow(BadRequestException);
    expect(() => service.normalizePhone('1234567890123456')).toThrow(BadRequestException);
  });

  it('requestCode создаёт пользователя и отправляет код 0000', async () => {
    const { service, prisma, sent } = makeService(null);
    await service.requestCode('+7 (912) 345-67-89');
    expect(prisma.user.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { phone: '79123456789' } }),
    );
    expect(sent).toEqual([{ phone: '79123456789', code: '0000' }]);
  });

  it('verify с неверным кодом → 401', async () => {
    const { service } = makeService({ id: 'u1', business: null });
    await service.requestCode('79123456789');
    await expect(service.verify('79123456789', '1111')).rejects.toThrow(UnauthorizedException);
  });

  it('verify без запроса кода → 401', async () => {
    const { service } = makeService({ id: 'u1', business: null });
    await expect(service.verify('79123456789', '0000')).rejects.toThrow(UnauthorizedException);
  });

  it('verify с кодом 0000 отдаёт токен с userId и businessId=null', async () => {
    const { service, jwt } = makeService({ id: 'u1', business: null });
    await service.requestCode('79123456789');
    const result = await service.verify('79123456789', '0000');
    expect(result).toEqual({ accessToken: 'TOKEN' });
    expect(jwt.signAsync).toHaveBeenCalledWith({ sub: 'u1', businessId: null });
  });

  it('verify при наличии бизнеса кладёт businessId в токен', async () => {
    const { service, jwt } = makeService({ id: 'u1', business: { id: 'b1' } });
    await service.requestCode('79123456789');
    await service.verify('79123456789', '0000');
    expect(jwt.signAsync).toHaveBeenCalledWith({ sub: 'u1', businessId: 'b1' });
  });

  it('повторный verify тем же кодом → 401 (код одноразовый)', async () => {
    const { service } = makeService({ id: 'u1', business: null });
    await service.requestCode('79123456789');
    await service.verify('79123456789', '0000');
    await expect(service.verify('79123456789', '0000')).rejects.toThrow(UnauthorizedException);
  });

  it('упавший P2002 upsert не роняет requestCode (гонка двойного клика)', async () => {
    const prisma = {
      user: {
        upsert: jest.fn().mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' })),
        findUnique: jest.fn().mockResolvedValue({ id: 'u1', business: null }),
      },
    } as unknown as PrismaService;
    const jwt = { signAsync: jest.fn().mockResolvedValue('TOKEN') } as unknown as JwtService;
    const sender: CodeSender = { send: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(prisma, jwt, sender);
    await expect(service.requestCode('79123456789')).resolves.toEqual({ sent: true });
  });

  it('больше 5 запросов кода в минуту → 400 (rate-limit)', async () => {
    const { service } = makeService(null);
    for (let i = 0; i < 5; i += 1) {
      await service.requestCode('79123456789');
    }
    await expect(service.requestCode('79123456789')).rejects.toThrow(BadRequestException);
    // другой номер не ограничен
    await expect(service.requestCode('79001112233')).resolves.toEqual({ sent: true });
  });
});
