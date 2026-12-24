// Единая канонизация телефона (решение «канонизация к 7XXXXXXXXXX», decisions.md).
// auth.service.normalizePhone бросает HTTP-исключения Nest — этот чистый вариант
// для сервисов, где нужна валидация без HTTP-контекста (booking).
import { BadRequestException } from '@nestjs/common';

export function normalizePhoneShared(raw: string): string {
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
