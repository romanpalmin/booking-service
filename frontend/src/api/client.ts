// Тонкий клиент API. Токен — из localStorage, 401 на защищённом вызове — разлогин.
// 401 на публичных вызовах (verify, book) — это «неверный код», а не «сессия
// истекла»: сессию не сносим (блокер ревьюера блока 7 — выбрасывало с публичной
// страницы и после неверного кода при живой сессии админа).
const TOKEN_KEY = "booking.token";

// localStorage может быть заблокирован (приватный режим и т.п.) — не роняем приложение
function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // нет хранилища — сессия просто не переживёт перезагрузку
  }
}

export function getToken(): string | null {
  return safeGet(TOKEN_KEY);
}

export function setToken(token: string | null) {
  safeSet(TOKEN_KEY, token);
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// onUnauthorized вешает session.ts (избегаем циклического импорта роутера)
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  opts: { auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...options, headers });
  if (res.status === 401 && opts.auth && getToken()) {
    // Только защищённый вызов с ранее выданным токеном значит «сессия мертва»
    setToken(null);
    onUnauthorized?.();
    throw new ApiError(401, "Сессия истекла");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // NestJS ValidationPipe: { message: string | string[] }
    const msg = Array.isArray(body.message)
      ? body.message.join("; ")
      : body.message;
    throw new ApiError(res.status, msg ?? `Ошибка ${res.status}`);
  }
  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  getAuth: <T>(path: string) => request<T>(path, {}, { auth: true }),
  post: <T>(path: string, data?: unknown) =>
    request<T>(path, {
      method: "POST",
      body: data === undefined ? undefined : JSON.stringify(data),
    }),
  postAuth: <T>(path: string, data?: unknown) =>
    request<T>(
      path,
      {
        method: "POST",
        body: data === undefined ? undefined : JSON.stringify(data),
      },
      { auth: true },
    ),
  putAuth: <T>(path: string, data: unknown) =>
    request<T>(
      path,
      { method: "PUT", body: JSON.stringify(data) },
      { auth: true },
    ),
};
