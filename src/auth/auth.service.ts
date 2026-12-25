import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SENDER } from './code-sender.tokens';
import { normalizePhoneShared } from '../booking/phone';
import type { CodeSender } from './code-sender';

// Код подтверждения тестового режима — задание требует 0000.
const TEST_CODE = '0000';
// Окно жизни «сессии входа» — сколько времени код считается запрошенным.
const CODE_TTL_MS = 10 * 60 * 1000;
// Простейший предел частоты запросов кода (прототип): не более 5 запросов на номер в минуту.
const REQUEST_LIMIT = 5;
const REQUEST_WINDOW_MS = 60 * 1000;

export interface PhoneCodeChallenge {
  phone: string;
  code: string;
  expiresAt: number;
}

@Injectable()
export class AuthService {
  // Прототип: вызов хранится в памяти процесса. При перезапуске нужно запросить код заново —
  // для демо приемлемо; в проде — таблица/redis с хэшем кода.
  private pending = new Map<string, PhoneCodeChallenge>();
  // окна запросов кода: phone → timestamps (прототип: in-memory)
  private requestTimes = new Map<string, number[]>();

  private assertRateLimit(phone: string): void {
    const now = Date.now();
    const times = (this.requestTimes.get(phone) ?? []).filter((t) => now - t < REQUEST_WINDOW_MS);
    if (times.length >= REQUEST_LIMIT) {
      throw new BadRequestException('Слишком много запросов кода, попробуйте через минуту');
    }
    times.push(now);
    this.requestTimes.set(phone, times);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(CODE_SENDER) private readonly codeSender: CodeSender,
  ) {}

  // Канонизация телефона — общий модуль booking/phone.ts (единый вид 7XXXXXXXXXX).
  normalizePhone(raw: string): string {
    return normalizePhoneShared(raw);
  }

  async requestCode(rawPhone: string): Promise<{ sent: true }> {
    const phone = this.normalizePhone(rawPhone);
    this.assertRateLimit(phone);

    // Пользователь создаётся при первом входе: регистрация и вход — один поток.
    // При параллельных запросах оба upsert'а могут проскочить «нет такого» и
    // столкнуться на unique(phone) — ловим P2002 и перечитываем.
    try {
      await this.prisma.user.upsert({
        where: { phone },
        update: {},
        create: { phone, firstName: '', lastName: '' },
      });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
    }

    const challenge: PhoneCodeChallenge = {
      phone,
      code: TEST_CODE,
      expiresAt: Date.now() + CODE_TTL_MS,
    };
    this.pending.set(phone, challenge);
    await this.codeSender.send(phone, challenge.code);
    return { sent: true };
  }

  // Проверка и гашение кода. Общий механизм: используется и входом, и записью
  // клиента (блок 4) — «подтверждение телефона» везде одно и то же.
  // consume=false — «проверить, но не гасить»: book() проверяет до транзакции,
  // а гасит только после успешной вставки брони, иначе код сгорал бы и от 409
  // («мест нет» → выбрал другое время → «код недействителен»).
  async verifyCode(phone: string, code: string, consume = true): Promise<void> {
    const challenge = this.pending.get(phone);
    if (!challenge || challenge.expiresAt < Date.now() || challenge.code !== code) {
      throw new UnauthorizedException('Код не совпадает или истёк');
    }
    if (consume) {
      this.pending.delete(phone);
    }
  }

  async verify(rawPhone: string, code: string): Promise<{ accessToken: string }> {
    const phone = this.normalizePhone(rawPhone);
    await this.verifyCode(phone, code);

    const user = await this.prisma.user.findUnique({
      where: { phone },
      include: { business: { select: { id: true } } },
    });
    if (!user) throw new UnauthorizedException('Пользователь не найден');

    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      businessId: user.business?.id ?? null,
    });
    return { accessToken };
  }

  // Данные текущего пользователя: роль на фронте выводится из наличия business.
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        phone: true,
        firstName: true,
        lastName: true,
        business: { select: { id: true, name: true, publicSlug: true } },
      },
    });
    if (!user) throw new UnauthorizedException('Пользователь не найден');
    return user;
  }

  // Дозаполнение профиля после входа (ТЗ п.1: имя и фамилия при регистрации).
  async updateProfile(userId: string, dto: { firstName: string; lastName: string }) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { firstName: dto.firstName, lastName: dto.lastName },
      select: {
        id: true,
        phone: true,
        firstName: true,
        lastName: true,
        business: { select: { id: true, name: true, publicSlug: true } },
      },
    });
    if (!user) throw new UnauthorizedException('Пользователь не найден');
    return user;
  }
}
