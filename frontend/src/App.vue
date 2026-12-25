<script setup lang="ts">
import { onMounted, watch } from "vue";
import { useRouter } from "vue-router";
import { useSession } from "./stores/session";
import { useTheme } from "./stores/theme";

const { me, loading, fetchMe, logout } = useSession();
const { theme, toggle } = useTheme();
const router = useRouter();

onMounted(fetchMe);

// 401 на защищённом вызове: session гасит me → топбар гаснет, а смонтированная
// auth-вьюха остаётся пустой до F5. Редиректим сразу (находка A ревьюера).
watch(me, (val, old) => {
  if (old !== null && val === null) router.push("/login");
});

function exit() {
  logout();
  router.push("/login");
}
</script>

<template>
  <div class="shell">
    <header v-if="me" class="topbar">
      <span class="topbar-title">Онлайн-запись</span>
      <nav>
        <RouterLink to="/admin">Кабинет админа</RouterLink>
        <RouterLink to="/my">Мои записи</RouterLink>
      </nav>
      <div class="topbar-right">
        <span class="muted">{{ me.firstName }} {{ me.lastName }}</span>
        <button
          class="theme-toggle"
          :title="theme === 'light' ? 'Тёмная тема' : 'Светлая тема'"
          @click="toggle"
        >
          {{ theme === "light" ? "🌙" : "☀️" }}
        </button>
        <button class="btn secondary exit" @click="exit">Выйти</button>
      </div>
    </header>

    <button
      v-else
      class="theme-toggle floating"
      :title="theme === 'light' ? 'Тёмная тема' : 'Светлая тема'"
      @click="toggle"
    >
      {{ theme === "light" ? "🌙" : "☀️" }}
    </button>

    <main>
      <div v-if="loading" class="muted">Загрузка…</div>
      <RouterView v-else />
    </main>
  </div>
</template>

<style scoped>
.shell {
  min-height: 100vh;
}

.topbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: var(--bg-card);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap; /* на 375px навигация переносится, а не выталкивает «Выйти» за экран */
}

.topbar-title {
  font-weight: 700;
}

.topbar nav {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.topbar nav a {
  text-decoration: none;
  color: var(--text-muted);
  font-weight: 500;
}

.topbar nav a.router-link-active {
  color: var(--accent);
}

.topbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 10px;
}

.theme-toggle {
  font: inherit;
  border: 1px solid var(--border);
  background: var(--bg-card);
  border-radius: 8px;
  padding: 4px 10px;
  cursor: pointer;
}

.theme-toggle.floating {
  position: fixed;
  top: 12px;
  right: 12px;
  z-index: 10;
}

main {
  max-width: 760px;
  margin: 0 auto;
  padding: 24px 16px;
}
</style>
