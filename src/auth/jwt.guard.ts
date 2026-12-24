import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import type { Request } from 'express';

export interface Actor {
  userId: string;
  businessId: string | null;
}

// Прикрепляет Actor к запросу. Подпись токена проверяет подлинность пользователя,
// но businessId сознательно перечитывается из БД: токен живёт 7 дней, а бизнес
// мог появиться после выдачи — иначе админ после регистрации бизнеса оставался
// «клиентом» до повторного входа. Из тела запроса businessId не берётся никогда.
@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { actor?: Actor }>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Нет токена');
    }
    let payload: { sub?: unknown; businessId?: unknown };
    try {
      payload = await this.jwt.verifyAsync(header.slice('Bearer '.length));
    } catch {
      throw new UnauthorizedException('Токен недействителен');
    }
    if (typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Токен без пользователя');
    }
    // Существование пользователя и его бизнес — из одного запроса: подпись
    // доказывает «токен наш», но пользователь мог быть удалён после выдачи.
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, business: { select: { id: true } } },
    });
    if (!user) throw new UnauthorizedException('Пользователь не найден');
    req.actor = { userId: user.id, businessId: user.business?.id ?? null };
    return true;
  }
}

export function getActor(req: Request & { actor?: Actor }): Actor {
  if (!req.actor) throw new UnauthorizedException('Нет актёра');
  return req.actor;
}
