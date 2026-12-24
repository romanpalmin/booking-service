/*
  Warnings:

  - Changed the type of `eventType` on the `WebhookDelivery` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "WebhookEventType" AS ENUM ('booking_created', 'booking_cancelled');

-- AlterTable
ALTER TABLE "Slot" ADD COLUMN     "isCurrent" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "startsAt" SET DATA TYPE TIMESTAMPTZ(3),
ALTER COLUMN "endsAt" SET DATA TYPE TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "WebhookDelivery" DROP COLUMN "eventType",
ADD COLUMN     "eventType" "WebhookEventType" NOT NULL;

-- Уникальность (businessId, startsAt) — частичный индекс только по актуальным слотам:
-- погашенные (isCurrent=false) сосуществуют с новыми слотами на то же время (пересборка расписания).
DROP INDEX IF EXISTS "Slot_businessId_startsAt_key";
CREATE UNIQUE INDEX "Slot_businessId_startsAt_current_key" ON "Slot"("businessId","startsAt") WHERE "isCurrent" = true;

-- Проверки диапазонов, которых не генерирует Prisma (weekday 0..6, минуты 0..1439, capacity >= 1, окно положительное)
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "chk_template_weekday" CHECK ("weekday" BETWEEN 0 AND 6);
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "chk_template_minutes" CHECK ("startMinutes" BETWEEN 0 AND 1439 AND "endMinutes" BETWEEN 0 AND 1439 AND "endMinutes" > "startMinutes");
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "chk_template_capacity" CHECK ("capacity" >= 1);
ALTER TABLE "Slot" ADD CONSTRAINT "chk_slot_capacity" CHECK ("capacity" >= 1);
ALTER TABLE "Slot" ADD CONSTRAINT "chk_slot_window" CHECK ("endsAt" > "startsAt");
