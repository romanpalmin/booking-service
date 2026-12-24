import { z } from 'zod';

// Валидация окружения на старте: без этого приложение поднимется с пустым
// JWT_SECRET и сломается на первом токене.
export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(16),
  WEBHOOK_URL: z.string().url(),
  PORT: z.coerce.number().int().positive().default(3230),
});

export type Env = z.infer<typeof envSchema>;
