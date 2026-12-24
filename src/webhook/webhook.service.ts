import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

// Отправка вебхуков с журналом доставок и повторами.
// Идемпотентность на стороне получателя — eventId (UUID) уникален на событие.
const MAX_ATTEMPTS = 5;
const RETRY_DELAY_MS = 5000;
// Тик догонялки чаще задержки повтора: nextAttemptAt ставится в момент завершения
// попытки, тики раз в 5с почти всегда шли мимо срока — фактический повтор был ~10с.
const RETRY_TICK_MS = 1000;
const TIMEOUT_MS = 5000;
// Зависшая PENDING (процесс умер между create и attempt) подбирается через 5 минут.
const PENDING_STALE_MS = 5 * 60 * 1000;

@Injectable()
export class WebhookService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookService.name);
  private retryTimer?: NodeJS.Timeout;
  // Защита догонялки от самопересечения: attempt живёт до 5с (таймаут),
  // интервал тоже 5с — два тика могли взять одну строку и отправить дважды.
  private retrying = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.retryTimer = setInterval(() => void this.processRetries(), RETRY_TICK_MS);
  }

  onModuleDestroy() {
    if (this.retryTimer) clearInterval(this.retryTimer);
  }

  /** Создать журнал доставки и отправить первой попыткой. Не бросает: ошибка — FAILED + повтор. */
  async enqueue(bookingId: string, eventType: 'booking.created' | 'booking.cancelled', payload: object): Promise<void> {
    const url = this.config.getOrThrow<string>('WEBHOOK_URL');
    const eventId = randomUUID();
    const body = { eventId, eventType, occurredAt: new Date().toISOString(), data: payload };

    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        eventId,
        bookingId,
        eventType: eventType.replace('.', '_') as 'booking_created' | 'booking_cancelled',
        url,
        payload: body as object,
        status: 'PENDING',
      },
    });
    await this.attempt(delivery.id);
  }

  /** Одна попытка доставки с таймаутом; результат — в журнал. */
  private async attempt(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({ where: { id: deliveryId } });
    if (!delivery || delivery.status === 'DELIVERED') return;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(delivery.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Event-Id': delivery.eventId },
        body: JSON.stringify(delivery.payload),
        signal: controller.signal,
      });
      const ok = res.ok;
      await this.prisma.webhookDelivery.update({
        where: { id: deliveryId },
        data: {
          status: ok ? 'DELIVERED' : 'FAILED',
          attempts: { increment: 1 },
          lastStatusCode: res.status,
          lastError: ok ? null : `HTTP ${res.status}`,
          nextAttemptAt: ok ? null : new Date(Date.now() + RETRY_DELAY_MS),
        },
      });
      if (!ok) this.logger.warn(`вебхук ${delivery.eventId}: HTTP ${res.status}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.webhookDelivery.update({
        where: { id: deliveryId },
        data: {
          status: 'FAILED',
          attempts: { increment: 1 },
          lastError: message.slice(0, 500),
          nextAttemptAt: new Date(Date.now() + RETRY_DELAY_MS),
        },
      });
      this.logger.warn(`вебхук ${delivery.eventId}: ${message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Догонялка: FAILED с attempts < MAX и прошедшим сроком — переотправка;
   * зависшая PENDING (процесс умер между create и attempt) — подбирается
   * по возрасту строки. PENDING со свежей попыткой в полёте не трогаем.
   */
  private async processRetries(): Promise<void> {
    if (this.retrying) return; // прошлая волна ещё не закончилась
    this.retrying = true;
    try {
      const stalePendingBefore = new Date(Date.now() - PENDING_STALE_MS);
      const due = await this.prisma.webhookDelivery.findMany({
        where: {
          AND: [
            { attempts: { lt: MAX_ATTEMPTS } },
            {
              OR: [
                { status: 'FAILED', nextAttemptAt: { lte: new Date() } },
                { status: 'PENDING', createdAt: { lte: stalePendingBefore } },
              ],
            },
          ],
        },
        take: 10,
      });
      for (const d of due) {
        await this.attempt(d.id);
      }
    } catch (error) {
      this.logger.error(`processRetries: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.retrying = false;
    }
  }
}
