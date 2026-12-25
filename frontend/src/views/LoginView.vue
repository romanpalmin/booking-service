<script setup lang="ts">
import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useSession } from "../stores/session";

const { login, requestCode, me } = useSession();
const router = useRouter();
const route = useRoute();

const phone = ref("");
const code = ref("");
const codeSent = ref(false);
const error = ref("");
const busy = ref(false);
// Подсказка после записи по ссылке: клиент не залогинен — войти тем же телефоном
const samePhoneHint = route.query.hint === "same-phone";

async function sendCode() {
  error.value = "";
  busy.value = true;
  try {
    await requestCode(phone.value);
    codeSent.value = true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Не удалось отправить код";
  } finally {
    busy.value = false;
  }
}

async function submit() {
  error.value = "";
  busy.value = true;
  try {
    await login(phone.value, code.value);
    // Админ — в кабинет, клиент — к своим записям (роль из наличия бизнеса)
    router.push(me.value?.business ? "/admin" : "/my");
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Ошибка входа";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="login-wrap">
    <div class="card login-card">
      <h1>Вход</h1>
      <p class="muted">
        По номеру телефона. Код подтверждения для тестирования — 0000.
      </p>
      <p v-if="samePhoneHint" class="hint">
        Вы записались — войдите тем же телефоном, чтобы видеть свои записи.
      </p>

      <div class="field">
        <label for="phone">Телефон</label>
        <input
          id="phone"
          v-model="phone"
          type="tel"
          placeholder="+7 900 000-00-00"
          :disabled="codeSent"
        />
      </div>

      <template v-if="codeSent">
        <div class="field">
          <label for="code">Код из SMS</label>
          <input
            id="code"
            v-model="code"
            inputmode="numeric"
            maxlength="8"
            @keyup.enter="submit"
          />
        </div>
        <button class="btn" :disabled="busy || code.length < 4" @click="submit">
          Войти
        </button>
        <button
          class="btn secondary"
          style="margin-left: 8px"
          @click="codeSent = false"
        >
          Другой номер
        </button>
      </template>
      <button
        v-else
        class="btn"
        :disabled="busy || phone.length < 10"
        @click="sendCode"
      >
        Получить код
      </button>

      <p v-if="error" class="error-text">{{ error }}</p>
    </div>
  </div>
</template>

<style scoped>
.login-wrap {
  display: flex;
  justify-content: center;
  padding-top: 48px;
}

.login-card {
  width: 100%;
  max-width: 380px;
}

h1 {
  margin: 0 0 4px;
  font-size: 22px;
}

.hint {
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 13px;
}
</style>
