import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import "./style.css";
import { getToken } from "./api/client";
import { useSession } from "./stores/session";

import LoginView from "./views/LoginView.vue";
import AdminView from "./views/AdminView.vue";
import PublicBookingView from "./views/PublicBookingView.vue";
import MyBookingsView from "./views/MyBookingsView.vue";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/login" },
    { path: "/login", component: LoginView },
    { path: "/admin", component: AdminView, meta: { auth: true } },
    { path: "/my", component: MyBookingsView, meta: { auth: true } },
    // Публичная запись по ссылке администратора: /b/<slug>
    { path: "/b/:slug", component: PublicBookingView },
  ],
});

// Guard: auth-роуты без токена — на вход (meta.auth объявлен и реально читается)
router.beforeEach(async (to) => {
  if (!to.meta.auth) return true;
  if (!getToken()) return "/login";
  // Токен есть — проверяем, что он живой (мёртвый → на вход)
  const { me, fetchMe } = useSession();
  if (me.value === null && !sessionLoaded) await fetchMe();
  return me.value !== null ? true : "/login";
});

let sessionLoaded = false;
router.afterEach(() => {
  sessionLoaded = true;
});

createApp(App).use(router).mount("#app");
