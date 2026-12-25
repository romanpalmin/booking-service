#!/usr/bin/env bash
# Синхронизация кода и подъём prod-стека на VPS (без sudo, ssh-алиас myrvps).
# Запуск из корня проекта: bash deploy/vps-deploy.sh
set -euo pipefail

VPS=myrvps
REMOTE=/home/deploy/apps/booking-service

echo "=== 1. Сборка фронта локально (до rsync) ==="
(cd frontend && npm ci && npm run build)
# Пустой dist при --delete снёс бы /var/www/booking-demo до нуля — не едем без него
[ -f frontend/dist/index.html ] || { echo "frontend/dist/index.html не собран — стоп"; exit 1; }

echo "=== 2. rsync кода (без node_modules, dist, .git, секретов) ==="
# .env НЕ переносим — на сервере свой
rsync -az --delete \
  --exclude node_modules --exclude dist --exclude frontend/dist \
  --exclude .git --exclude .env --exclude .claude --exclude docs \
  --exclude JOURNAL.md --exclude CLAUDE.md --exclude AGENTS.md --exclude .tmp \
  ./ "$VPS:$REMOTE"/

echo "=== 3. .env на сервере ==="
# POSTGRES_PASSWORD генерится вместе с JWT_SECRET: db наружу не публикуется,
# но пароль не должен быть словарным дефолтом (он виден в docker inspect)
ssh "$VPS" "cd $REMOTE && if [ ! -f .env ]; then printf 'JWT_SECRET=\"%s\"\nPOSTGRES_PASSWORD=\"%s\"\nWEBHOOK_URL=\"http://receiver:3240/webhook\"\nPORT=3230\n' \"\$(openssl rand -hex 32)\" \"\$(openssl rand -hex 16)\" > .env; echo 'создан с новыми секретами'; else echo 'уже есть — не трогаю'; fi"

echo "=== 4. prod-стек (build + up) ==="
ssh "$VPS" "cd $REMOTE && docker compose -f docker-compose.prod.yml up -d --build"

echo "=== 5. статика фронта ==="
rsync -az --delete frontend/dist/ "$VPS:/var/www/booking-demo/"

echo "=== 6. живая проверка ==="
sleep 5
ssh "$VPS" "curl -s http://127.0.0.1:3230/api/health && echo && curl -s -o /dev/null -w 'receiver: %{http_code}\n' http://127.0.0.1:3240/deliveries"
curl -s https://booking-demo.palmira-lab.online/api/health && echo " ← снаружи"
