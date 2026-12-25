// Типы ответов API (общие для вьюх)
export interface Me {
  id: string;
  phone: string;
  firstName: string;
  lastName: string;
  business: { id: string; name: string | null; publicSlug: string } | null;
}

export interface DaySchedule {
  weekday: number;
  startMinutes: number;
  endMinutes: number;
  format: "INDIVIDUAL" | "GROUP";
  capacity: number;
}

export interface SlotView {
  id: string;
  startsAt: string;
  endsAt: string;
  format: "INDIVIDUAL" | "GROUP";
  capacity: number;
  booked: number;
  available: number;
}

export interface MyBooking {
  id: string;
  status: "ACTIVE" | "CANCELLED";
  createdAt: string;
  cancelledAt: string | null;
  slot: {
    id: string;
    startsAt: string;
    endsAt: string;
    format: "INDIVIDUAL" | "GROUP";
    capacity: number;
    business: { id: string; name: string | null; publicSlug: string };
  };
}

/** Дата слота по дням для группировки: «2026-12-25» в московском времени. */
export function toMoscow(iso: string): {
  dayKey: string;
  time: string;
  weekday: number;
} {
  const d = new Date(new Date(iso).getTime() + 3 * 3600 * 1000);
  return {
    dayKey: d.toISOString().slice(0, 10),
    time: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`,
    weekday: d.getUTCDay(),
  };
}

export const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"] as const;

/** Минуты от полуночи → «10:00». */
export function minutesToTime(m: number): string {
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Человекочитаемая дата: «25 декабря, четверг». */
export function humanDay(dayKey: string): string {
  const months = [
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
  ];
  // Полдень по Москве: день недели и число не съедут на границе суток
  const d = new Date(`${dayKey}T12:00:00+03:00`);
  const wd = WEEKDAYS[d.getUTCDay()];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}, ${wd}`;
}

/** «10:00» из ISO-строки (в московском времени). */
export function moscowTime(iso: string): string {
  return toMoscow(iso).time;
}

/** Московский день ISO-строки — единая замена iso.slice(0,10) (UTC-день врёт у полуночи). */
export function moscowDayKey(iso: string): string {
  return toMoscow(iso).dayKey;
}
