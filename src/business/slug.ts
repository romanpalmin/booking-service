import { BadRequestException } from '@nestjs/common';

// Алфавит без похожих символов (0/O, 1/l/I) — ссылку будут диктовать голосом.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

export function generateSlug(random: () => number = Math.random): string {
  let slug = '';
  for (let i = 0; i < 8; i += 1) {
    slug += ALPHABET[Math.floor(random() * ALPHABET.length)];
  }
  return slug;
}

// Генерация с проверкой уникальности: коллизия маловероятна (31^8 ≈ 8.5e11),
// но treated явно, а не «повезёт».
export async function generateUniqueSlug(
  isTaken: (slug: string) => Promise<boolean>,
  attempts = 5,
): Promise<string> {
  for (let i = 0; i < attempts; i += 1) {
    const slug = generateSlug();
    if (!(await isTaken(slug))) return slug;
  }
  throw new BadRequestException('Не удалось подобрать уникальную ссылку, попробуйте ещё раз');
}
