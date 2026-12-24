import { z } from 'zod';

// Валидация окружения на старте: без этого приложение поднимется с пустым
// JWT_SECRET и сломается на первом токене.
const FORBIDDEN_SECRETS = ['change-me-in-production', 'change-me'];

export const envSchema = z
  .object({
    DATABASE_URL: z.string().url(),
    JWT_SECRET: z.string().min(16),
    WEBHOOK_URL: z.string().url(),
    PORT: z.coerce.number().int().positive().default(3230),
  })
  .superRefine((env, ctx) => {
    // Заглушка из .env.example — это известный секрет: любой читатель репозитория
    // может подписать ею токен и войти любым пользователем. Падаем на старте.
    if (FORBIDDEN_SECRETS.includes(env.JWT_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET — заглушка из примера. Сгенерируйте реальный: openssl rand -hex 32',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
