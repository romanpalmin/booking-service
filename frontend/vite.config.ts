import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    // Дев-режим: /api проксируется на NestJS (3230). В проде — nginx.
    proxy: {
      "/api": "http://localhost:3230",
    },
  },
});
