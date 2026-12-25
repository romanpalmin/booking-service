<script setup lang="ts">
import { onMounted, ref } from "vue";
import { api } from "../api/client";
import {
  humanDay,
  moscowDayKey,
  moscowTime,
  type MyBooking,
} from "../api/types";

const bookings = ref<MyBooking[]>([]);
const loading = ref(true);
const error = ref("");
const cancelling = ref<string | null>(null);

async function load() {
  loading.value = true;
  error.value = "";
  try {
    bookings.value = await api.getAuth<MyBooking[]>("/api/bookings/me");
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Ошибка";
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function cancel(b: MyBooking) {
  if (
    !confirm(
      `Отменить запись на ${humanDay(moscowDayKey(b.slot.startsAt))} ${moscowTime(b.slot.startsAt)}?`,
    )
  )
    return;
  cancelling.value = b.id;
  error.value = "";
  try {
    await api.postAuth(`/api/bookings/${b.id}/cancel`);
    await load(); // перечитываем — место освободилось
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Ошибка отмены";
  } finally {
    cancelling.value = null;
  }
}
</script>

<template>
  <div>
    <h1>Мои записи</h1>
    <p class="muted">
      Все ваши записи по всем бизнесам. Отмена освобождает место сразу.
    </p>

    <div v-if="loading" class="muted">Загрузка…</div>
    <p v-else-if="error" class="error-text">{{ error }}</p>

    <div v-else-if="bookings.length === 0" class="card">
      <p class="muted" style="margin: 0">
        Пока записей нет — откройте ссылку календаря и запишитесь.
      </p>
    </div>

    <div v-else class="list">
      <div v-for="b in bookings" :key="b.id" class="card booking">
        <div class="booking-main">
          <div class="booking-when">
            <strong>{{ humanDay(moscowDayKey(b.slot.startsAt)) }}</strong>
            <span
              >{{ moscowTime(b.slot.startsAt) }}–{{
                moscowTime(b.slot.endsAt)
              }}</span
            >
          </div>
          <div class="booking-what">
            <span class="biz">{{ b.slot.business.name || "Календарь" }}</span>
            <span
              class="badge"
              :class="b.slot.format === 'GROUP' ? 'group' : 'individual'"
            >
              {{ b.slot.format === "GROUP" ? "групповая" : "индивидуальная" }}
            </span>
            <span
              class="badge"
              :class="b.status === 'ACTIVE' ? 'active' : 'cancelled'"
            >
              {{ b.status === "ACTIVE" ? "активна" : "отменена" }}
            </span>
          </div>
        </div>
        <button
          v-if="b.status === 'ACTIVE'"
          class="btn danger"
          :disabled="cancelling === b.id"
          @click="cancel(b)"
        >
          {{ cancelling === b.id ? "Отменяем…" : "Отменить" }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
h1 {
  font-size: 22px;
  margin-bottom: 4px;
}

.list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 14px;
}

.booking {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
}

.booking-main {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.booking-when {
  display: flex;
  gap: 10px;
  align-items: baseline;
}

.booking-what {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.biz {
  font-size: 13px;
  color: var(--text-muted);
}
</style>
