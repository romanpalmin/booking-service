import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SENDER } from './code-sender.tokens';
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

  // Канонизация телефона: только цифры + приведение российского номера к единому
  // виду 7XXXXXXXXXX. Без этого +7/8/«голый» номер создадут три разных аккаунта
  // и «все мои записи» развалится. Десять цифр без кода страны считаем РФ-номером.
  normalizePhone(raw: string): string {
    let digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('8')) {
      digits = `7${digits.slice(1)}`;
    } else if (digits.length === 10) {
      digits = `7${digits}`;
    }
    if (digits.length !== 11 || !digits.startsWith('7')) {
      throw new BadRequestException('Некорректный номер телефона');
    }
    return digits;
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

  async verify(rawPhone: string, code: string): Promise<{ accessToken: string }> {
    const phone = this.normalizePhone(rawPhone);
    const challenge = this.pending.get(phone);

    if (!challenge || challenge.expiresAt < Date.now() || challenge.code !== code) {
      throw new UnauthorizedException('Код не совпадает или истёк');
    }
    this.pending.delete(phone);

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
}
