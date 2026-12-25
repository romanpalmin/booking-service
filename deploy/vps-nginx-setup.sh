#!/usr/bin/env bash
# Деплой booking-demo на VPS: nginx-сайт + HTTPS-сертификат.
# Запускает РОМАН руками: `! ssh -t myrvps 'bash -s' < deploy/vps-nginx-setup.sh`
# (нужен sudo). Конфиг встроен в скрипт — файлы проекта на VPS не нужны.
# Идемпотентен: повторный запуск безопасен.
set -euo pipefail

DOMAIN=booking-demo.palmira-lab.online

echo "=== 1. nginx-сайт ==="
sudo tee /etc/nginx/sites-available/booking-demo > /dev/null << 'NGINX'
# Стенд booking-demo: статика Vue + прокси API и приёмника вебхуков.
server {
    listen 80;
    listen [::]:80;
    server_name booking-demo.palmira-lab.online;
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name booking-demo.palmira-lab.online;

    ssl_certificate /etc/letsencrypt/live/booking-demo.palmira-lab.online/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/booking-demo.palmira-lab.online/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    # SPA: хешированные ассеты — кэш на год
    root /var/www/booking-demo;
    index index.html;

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }
    location / {
        add_header Cache-Control "no-cache";
        try_files $uri $uri/ /index.html;
    }

    # API бэкенда (NestJS в контейнере, 127.0.0.1:3230)
    location /api/ {
        proxy_pass http://127.0.0.1:3230;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Приёмник вебхуков (демо внешней системы): наружу только чтение журнала.
    # Точный location вместо префикса: анонимный POST /webhook-mock/webhook
    # писал произвольные события в публичный журнал (вектор спама/забивания
    # диска). Вебхуки приложения идут по внутренней сети compose, не через nginx.
    location = /webhook-mock/deliveries {
        rewrite ^ /deliveries break;
        proxy_pass http://127.0.0.1:3240;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }

    client_max_body_size 2m;
}
NGINX
sudo ln -sf /etc/nginx/sites-available/booking-demo /etc/nginx/sites-enabled/booking-demo
sudo nginx -t

echo "=== 2. сертификат: домен в общий cert palmira-lab.ru (expand) ==="
if ! sudo certbot certificates 2>/dev/null | grep -q "$DOMAIN"; then
  sudo certbot --nginx -d "$DOMAIN" --expand --non-interactive --agree-tos
else
  echo "домен уже в сертификате"
fi

echo "=== 3. перечитать nginx ==="
sudo systemctl reload nginx
echo "готово: https://$DOMAIN"
