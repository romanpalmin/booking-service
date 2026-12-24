-- endMinutes = 1440 (полночь) разрешён: рабочий день 23:00–24:00 — реальный кейс
-- сервисного бизнеса (найдено ревьюером блока 3).
ALTER TABLE "ScheduleTemplate" DROP CONSTRAINT "chk_template_minutes";
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "chk_template_minutes" CHECK ("startMinutes" BETWEEN 0 AND 1439 AND "endMinutes" BETWEEN 1 AND 1440 AND "endMinutes" > "startMinutes");
