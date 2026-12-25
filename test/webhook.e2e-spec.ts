import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";

// Вебхук: реальная сетевая доставка на независимый приёмник (свой экземпляр
// на 127.0.0.1:3240, поднимается тестом), журнал в WebhookDelivery,
// повтор при недоступности получателя (догонялка processRetries).
describe("Webhook (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let receiver: ChildProcess;
  let receiverLog: string;
  let slug: string;
  let businessId: string;
  const PREFIX = "79009995";

  async function cleanup() {
    const stale = await prisma.user.findMany({
      where: { phone: { startsWith: PREFIX } },
      select: { id: true },
    });
    const ids = stale.map((u) => u.id);
    if (ids.length === 0) return;
    await prisma.webhookDelivery.deleteMany({
      where: {
        booking: {
          OR: [
            { clientId: { in: ids } },
            { slot: { business: { ownerId: { in: ids } } } },
          ],
        },
      },
    });
    await prisma.booking.deleteMany({
      where: {
        OR: [
          { clientId: { in: ids } },
          { slot: { business: { ownerId: { in: ids } } } },
        ],
      },
    });
    await prisma.slot.deleteMany({
      where: { business: { ownerId: { in: ids } } },
    });
    await prisma.scheduleTemplate.deleteMany({
      where: { business: { ownerId: { in: ids } } },
    });
    await prisma.business.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }

  async function login(phone: string): Promise<string> {
    await request(app.getHttpServer())
      .post("/api/auth/request-code")
      .send({ phone });
    const res = await request(app.getHttpServer())
      .post("/api/auth/verify")
      .send({ phone, code: "0000" });
    return res.body.accessToken;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.setGlobalPrefix("api");
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();

    // Свой приёмник: не зависим от ручного запуска, журнал во временном файле
    receiverLog = join(
      mkdtempSync(join(tmpdir(), "webhook-e2e-")),
      "log.jsonl",
    );
    receiver = spawn(process.execPath, ["receiver/receiver.mjs"], {
      cwd: join(__dirname, ".."),
      env: { ...process.env, RECEIVER_PORT: "3240", RECEIVER_LOG: receiverLog },
      stdio: "ignore",
    });

    const token = await login(`${PREFIX}001`);
    const reg = await request(app.getHttpServer())
      .post("/api/business/register")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Вебхук-студия" });
    expect(reg.status).toBe(201);
    slug = reg.body.publicSlug;

    const business = await prisma.business.findUnique({
      where: { publicSlug: slug },
    });
    businessId = business!.id;
    const day = new Date(Date.now() + 24 * 3600 * 1000);
    day.setHours(10, 0, 0, 0);
    await prisma.slot.create({
      data: {
        businessId,
        startsAt: day,
        endsAt: new Date(day.getTime() + 3600 * 1000),
        format: "INDIVIDUAL",
        capacity: 10, // запас: три теста пишут на один слот
      },
    });
  });

  async function book(phone: string, first: string, last: string) {
    await request(app.getHttpServer())
      .post("/api/auth/request-code")
      .send({ phone });
    const slots = await prisma.slot.findMany({
      where: { businessId },
      orderBy: { startsAt: "asc" },
    });
    const res = await request(app.getHttpServer())
      .post(`/api/public/b/${slug}/book`)
      .send({
        slotId: slots[0].id,
        firstName: first,
        lastName: last,
        phone,
        code: "0000",
      });
    expect(res.status).toBe(201);
    return res.body.bookingId as string;
  }

  /** Ждёт, пока delivery удовлетворит предикат (доставка асинхронная). */
  async function waitFor(
    bookingId: string,
    pred: (d: { status: string; attempts: number }) => boolean,
    ms = 8000,
  ) {
    const deadline = Date.now() + ms;
    let last: { status: string; attempts: number } | undefined;
    while (Date.now() < deadline) {
      const d = await prisma.webhookDelivery.findFirst({
        where: { bookingId },
      });
      if (d) {
        last = { status: d.status, attempts: d.attempts };
        if (pred(last)) return last;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return last;
  }

  afterAll(async () => {
    receiver?.kill();
    await cleanup();
    if (receiverLog) rmSync(receiverLog, { force: true });
    await app.close();
  });

  it("создание записи → booking.created реально доставлен по сети на приёмник", async () => {
    const phone = `${PREFIX}010`;
    const bookingId = await book(phone, "Веб", "Хук");

    const delivered = await waitFor(bookingId, (d) => d.status === "DELIVERED");
    expect(delivered).toBeDefined();

    const row = await prisma.webhookDelivery.findFirst({
      where: { bookingId, eventType: "booking_created" },
    });
    expect(row!.eventId).toMatch(/[0-9a-f-]{36}/);
    expect(row!.lastStatusCode).toBe(200);

    // Приёмник получил событие по сети (его журнал отдаёт GET /deliveries)
    const log = await fetch("http://127.0.0.1:3240/deliveries").then((r) =>
      r.json(),
    );
    const received = log.events.find(
      (e: { eventId: string }) => e.eventId === row!.eventId,
    );
    expect(received).toBeDefined();
    expect(received.body.eventType).toBe("booking.created");
    expect(received.body.data.bookingId).toBe(bookingId);
    // ПДн наружу не уходят: /deliveries — публичный эндпоинт демо, клиент в
    // ответе обезличен (в журнале-файле и в доставленном payload он целый)
    expect(received.body.data.client.phone).toBe("***");
    expect(received.headers["x-event-id"]).toBe(row!.eventId);
  }, 20000);

  it("отмена записи → booking.cancelled доставлен", async () => {
    const phone = `${PREFIX}011`;
    const bookingId = await book(phone, "Отм", "Ена");
    await waitFor(bookingId, (d) => d.status === "DELIVERED");

    // Клиент входит тем же телефоном и отменяет
    const token = await login(phone);
    const cancel = await request(app.getHttpServer())
      .post(`/api/bookings/${bookingId}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancel.status).toBe(201);

    // Вторая delivery по тому же bookingId: две строки (created + cancelled)
    const rows = await waitForDeliveryCount(bookingId, 2);
    expect(rows.map((r) => r.eventType)).toEqual([
      "booking_created",
      "booking_cancelled",
    ]);
    expect(rows.every((r) => r.status === "DELIVERED")).toBe(true);

    const log = await fetch("http://127.0.0.1:3240/deliveries").then((r) =>
      r.json(),
    );
    const ev = log.events.find(
      (e: { eventId: string }) => e.eventId === rows[1].eventId,
    );
    expect(ev.body.eventType).toBe("booking.cancelled");
  }, 20000);

  it("недоступный получатель → FAILED, догонялка делает повтор (attempts растёт)", async () => {
    const phone = `${PREFIX}012`;
    const bookingId = await book(phone, "Ре", "Трай");

    // Дожидаемся терминального состояния первой попытки, чтобы не гоняться
    // с попыткой, которая ещё в полёте (она перезаписала бы наше FAILED)
    await waitFor(bookingId, (d) => d.status === "DELIVERED");

    // Теперь устраиваем retry-сценарий: FAILED, попытка была 1 (< MAX),
    // срок повтора уже прошёл, URL — мёртвый порт
    await prisma.webhookDelivery.updateMany({
      where: { bookingId },
      data: {
        url: "http://127.0.0.1:1/webhook",
        status: "FAILED",
        attempts: 1,
        nextAttemptAt: new Date(Date.now() - 1000),
      },
    });

    const after = await waitFor(bookingId, (d) => d.attempts >= 2, 12000);
    expect(after).toBeDefined();
    expect(after!.status).toBe("FAILED");
    const row = await prisma.webhookDelivery.findFirst({
      where: { bookingId },
    });
    expect(row!.lastError).toBeTruthy();
    expect(row!.nextAttemptAt).not.toBeNull();
  }, 20000);

  it("зависшая PENDING (процесс умер до попытки) → догонялка подбирает по возрасту", async () => {
    const phone = `${PREFIX}013`;
    const bookingId = await book(phone, "Пен", "Динг");

    // Дожидаемся терминального состояния штатной доставки, затем превращаем
    // строку в «осиротевшую»: PENDING, попыток не было, создана 6 минут назад
    await waitFor(bookingId, (d) => d.status === "DELIVERED");
    await prisma.webhookDelivery.updateMany({
      where: { bookingId },
      data: {
        status: "PENDING",
        attempts: 0,
        lastStatusCode: null,
        lastError: null,
        nextAttemptAt: null,
        createdAt: new Date(Date.now() - 6 * 60 * 1000),
        updatedAt: new Date(Date.now() - 6 * 60 * 1000),
      },
    });

    // Догонялка (тик 1с) должна подобрать строку старше 5 минут и доставить
    const after = await waitFor(
      bookingId,
      (d) => d.status === "DELIVERED" && d.attempts >= 1,
      10000,
    );
    // waitFor по таймауту возвращает last, а не undefined — проверяем состояние по-настоящему
    expect(after!.status).toBe("DELIVERED");
    expect(after!.attempts).toBeGreaterThanOrEqual(1);

    // Свежая PENDING (младше 5 минут) не трогается — до проверки берём другую бронь
    const phone2 = `${PREFIX}014`;
    const bookingId2 = await book(phone2, "Свеж", "Ая");
    await waitFor(bookingId2, (d) => d.status === "DELIVERED");
    await prisma.webhookDelivery.updateMany({
      where: { bookingId: bookingId2 },
      data: {
        status: "PENDING",
        attempts: 0,
        lastStatusCode: null,
        lastError: null,
        nextAttemptAt: null,
      },
    });
    await new Promise((r) => setTimeout(r, 3000));
    const fresh = await prisma.webhookDelivery.findFirst({
      where: { bookingId: bookingId2 },
    });
    expect(fresh!.status).toBe("PENDING");
    expect(fresh!.attempts).toBe(0);
  }, 25000);

  /** Ждёт появления count delivery-строк по bookingId. */
  async function waitForDeliveryCount(
    bookingId: string,
    count: number,
    ms = 8000,
  ) {
    const deadline = Date.now() + ms;
    let rows: { eventId: string; eventType: string; status: string }[] = [];
    while (Date.now() < deadline) {
      rows = await prisma.webhookDelivery.findMany({
        where: { bookingId },
        orderBy: { createdAt: "asc" },
      });
      if (rows.length >= count && rows.every((r) => r.status === "DELIVERED"))
        return rows;
      await new Promise((r) => setTimeout(r, 200));
    }
    return rows;
  }
});
