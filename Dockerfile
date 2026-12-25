# Приложение (NestJS): сборка в контейнере, prod-зависимости, миграции на старте.
FROM node:24-slim AS build
# openssl нужен Prisma: без него каждый старт печатает warning про libssl
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# npm config: install-скрипты prisma/engines нужны для генерации клиента
RUN npm config set ignore-scripts false && npm ci --ignore-scripts=false
COPY prisma ./prisma
RUN npx prisma generate
COPY src ./src
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
RUN npm run build

FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm config set ignore-scripts false && npm ci --omit=dev --ignore-scripts=false && npm cache clean --force
COPY prisma ./prisma
RUN npx prisma generate
COPY --from=build /app/dist ./dist
# старт: миграции (deploy безопасен — только применяет) → приложение
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
