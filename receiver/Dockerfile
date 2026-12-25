FROM node:24-slim
WORKDIR /app
COPY receiver/receiver.mjs ./receiver.mjs
ENV RECEIVER_PORT=3240 RECEIVER_LOG=/data/log.jsonl
CMD ["node", "receiver.mjs"]
