#!/usr/bin/env node
// Независимый приёмник вебхуков (решение «не заглушка внутри приложения»):
// отдельный HTTP-сервис, принимает события, пишет в журнал-файл, отдаёт журнал.
// Порт 3240 (только 127.0.0.1 — наружу через nginx /webhook-mock).
import http from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

const PORT = Number(process.env.RECEIVER_PORT) || 3240;
const LOG_FILE = process.env.RECEIVER_LOG || '/tmp/webhook-receiver/log.jsonl';
const MAX_BODY = 1_000_000; // лимит тела запроса (стенд публичный через nginx)

mkdirSync(dirname(LOG_FILE), { recursive: true });

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/webhook') {
    let body = '';
    let oversized = false;
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY) {
        oversized = true;
        req.destroy(); // обрываем соединение, тело не парсим
      }
    });
    req.on('end', () => {
      if (oversized) return; // соединение уже оборвано
      try {
        const event = JSON.parse(body);
        const record = {
          receivedAt: new Date().toISOString(),
          eventId: event.eventId ?? null,
          eventType: event.eventType ?? null,
          headers: { 'x-event-id': req.headers['x-event-id'] ?? null },
          body: event,
        };
        appendFileSync(LOG_FILE, JSON.stringify(record) + '\n');
        console.log(`[${record.receivedAt}] ${record.eventType} eventId=${record.eventId}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ received: true, eventId: record.eventId }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid json' }));
      }
    });
    return;
  }

  if (req.method === 'GET' && req.url === '/deliveries') {
    // Только последние 200 событий (журнал за долгий стенд не должен уйти в память целиком)
    const lines = existsSync(LOG_FILE) ? readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean) : [];
    const tail = lines.slice(-200);
    const events = tail.map((l) => {
      const e = JSON.parse(l);
      // Эндпоинт публичный (демо): персональные данные клиента из тела не отдаём.
      // В журнале-файле payload остаётся целиком — он нужен для отладки доставки.
      if (e.body && e.body.data && e.body.data.client) {
        e.body = { ...e.body, data: { ...e.body.data, client: { phone: '***', firstName: '***', lastName: '***' } } };
      }
      return e;
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ total: lines.length, shown: events.length, events }, null, 2));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

// В контейнере слушать 0.0.0.0: docker-proxy стучится в IP контейнера, не в его
// loopback; наружу порт всё равно не публикуется без привязки к 127.0.0.1 хоста.
const HOST = process.env.RECEIVER_HOST || '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log(`webhook receiver listening on ${HOST}:${PORT}, log: ${LOG_FILE}`);
});
