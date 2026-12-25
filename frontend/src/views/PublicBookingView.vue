<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { api } from "../api/client";
import {
  humanDay,
  moscowDayKey,
  moscowTime,
  type SlotView,
} from "../api/types";

const route = useRoute();
const router = useRouter();
const slug = route.params.slug as string;

const slots = ref<SlotView[]>([]);
const loadError = ref("");
const loading = ref(true);

// Выбранный слот и форма
const selected = ref<SlotView | null>(null);
const form = ref({ firstName: "", lastName: "", phone: "" });
const codeSent = ref(false);
const code = ref("");
const busy = ref(false);
const bookError = ref("");
const bookedSlot = ref<SlotView | null>(null);

// Группировка по дням: API отдаёт 240+ слотов (30 дней × 8 часов) —
// фронт группирует (решение в JOURNAL, блок 7). День — московский (toMoscow):
// UTC-день врёт у полуночи (блокер ревьюера: 00:00 МСК = предыдущий UTC-день)
const byDay = computed(() => {
  const map = new Map<string, SlotView[]>();
  for (const s of slots.value) {
    const day = moscowDayKey(s.startsAt);
    const list = map.get(day) ?? [];
    list.push(s);
    map.set(day, list);
  }
  return [...map.entries()].map(([day, list]) => ({ day, list }));
});

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    slots.value = await api.get<SlotView[]>(`/api/public/b/${slug}/slots`);
  } catch (e) {
    loadError.value =
      e instanceof Error ? e.message : "Не удалось загрузить расписание";
  } finally {
    loading.value = false;
  }
}

onMounted(load);

function pick(slot: SlotView) {
  if (slot.available <= 0) return;
  selected.value = slot;
  bookError.value = "";
  bookedSlot.value = null;
  codeSent.value = false;
}

async function sendCode() {
  bookError.value = "";
  busy.value = true;
  try {
    await api.post("/api/auth/request-code", { phone: form.value.phone });
    codeSent.value = true;
  } catch (e) {
    bookError.value = e instanceof Error ? e.message : "Ошибка";
  } finally {
    busy.value = false;
  }
}

async function submit() {
  if (!selected.value) return;
  bookError.value = "";
  busy.value = true;
  try {
    await api.post(`/api/public/b/${slug}/book`, {
      slotId: selected.value.id,
      firstName: form.value.firstName,
      lastName: form.value.lastName,
      phone: form.value.phone,
      code: code.value,
    });
    bookedSlot.value = selected.value;
    selected.value = null;
    code.value = "";
    codeSent.value = false;
    await load(); // перечитываем занятость
  } catch (e) {
    bookError.value = e instanceof Error ? e.message : "Ошибка записи";
  } finally {
    busy.value = false;
  }
}

function toMy() {
  // Клиент после записи, скорее всего, не залогинен (запись шла без сессии) —
  // ведём на вход с подсказкой, а не в пустой кабинет
  router.push({ path: "/login", query: { hint: "same-phone" } });
}

function closeModal() {
  selected.value = null;
  bookError.value = "";
}
</script>

<template>
  <div>
    <h1>Запись</h1>

    <div v-if="loading" class="muted">Загрузка расписания…</div>
    <div v-else-if="loadError" class="card">
      <p class="error-text">{{ loadError }}</p>
    </div>

    <template v-else>
      <div v-if="bookedSlot" class="card success-card">
        <h2>Вы записаны ✅</h2>
        <p>
          {{ humanDay(moscowDayKey(bookedSlot.startsAt)) }} в
          {{ moscowTime(bookedSlot.startsAt) }}–{{
            moscowTime(bookedSlot.endsAt)
          }}
        </p>
        <button class="btn" @click="toMy">Мои записи</button>
      </div>

      <div v-for="group in byDay" :key="group.day" class="day-group">
        <h3>{{ humanDay(group.day) }}</h3>
        <div class="slots">
          <button
            v-for="s in group.list"
            :key="s.id"
            class="slot"
            :class="{ full: s.available <= 0, selected: selected?.id === s.id }"
            :disabled="s.available <= 0"
            @click="pick(s)"
          >
            <span class="slot-time">{{ moscowTime(s.startsAt) }}</span>
            <span v-if="s.format === 'GROUP'" class="slot-cap">
              {{ s.available }}/{{ s.capacity }}
            </span>
            <span v-else-if="s.available <= 0" class="slot-cap">занято</span>
          </button>
        </div>
      </div>

      <!-- Форма записи — модальное окно поверх списка (форма внизу страницы
           была неочевидна: выбрал слот — а вводить данные надо скроллом искать) -->
      <div v-if="selected" class="modal-overlay" @click.self="closeModal">
        <div class="card book-card">
          <div class="modal-head">
            <h2>
              Запись на {{ moscowTime(selected.startsAt) }}–{{
                moscowTime(selected.endsAt)
              }}
            </h2>
            <button
              class="modal-close"
              aria-label="Закрыть"
              @click="closeModal"
            >
              ✕
            </button>
          </div>
          <p class="muted">
            {{ humanDay(moscowDayKey(selected.startsAt)) }} ·
            {{
              selected.format === "GROUP"
                ? `групповой, мест: ${selected.available} из ${selected.capacity}`
                : "индивидуальный"
            }}
          </p>

          <div class="name-row">
            <div class="field">
              <label for="bfn">Имя</label>
              <input id="bfn" v-model="form.firstName" maxlength="60" />
            </div>
            <div class="field">
              <label for="bln">Фамилия</label>
              <input id="bln" v-model="form.lastName" maxlength="60" />
            </div>
          </div>
          <div class="field">
            <label for="bphone">Телефон</label>
            <input
              id="bphone"
              v-model="form.phone"
              type="tel"
              placeholder="+7 900 000-00-00"
              :disabled="codeSent"
            />
          </div>

          <template v-if="codeSent">
            <div class="field">
              <label for="bcode">Код из SMS (0000)</label>
              <input
                id="bcode"
                v-model="code"
                inputmode="numeric"
                maxlength="8"
                @keyup.enter="submit"
              />
            </div>
            <button
              class="btn"
              :disabled="
                busy || code.length < 4 || !form.firstName || !form.lastName
              "
              @click="submit"
            >
              Записаться
            </button>
          </template>
          <button
            v-else
            class="btn"
            :disabled="
              busy ||
              !form.firstName ||
              !form.lastName ||
              form.phone.length < 10
            "
            @click="sendCode"
          >
            Подтвердить телефон
          </button>

          <p v-if="bookError" class="error-text">{{ bookError }}</p>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.name-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap; /* 320/375px: поля переносятся, а не выталкивают страницу */
}

.name-row .field {
  flex: 1 1 140px;
  min-width: 0;
}
h1 {
  font-size: 22px;
}

.day-group {
  margin: 18px 0;
}

h3 {
  font-size: 15px;
  margin: 0 0 8px;
  color: var(--text-muted);
}

.slots {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.slot {
  font: inherit;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 84px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text);
  cursor: pointer;
}

.slot:hover:not(:disabled) {
  border-color: var(--accent);
}

.slot.selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.slot.full {
  opacity: 0.5;
  cursor: not-allowed;
  background: var(--bg-inset);
}

.slot-time {
  font-weight: 600;
}

.slot-cap {
  font-size: 12px;
  color: var(--text-muted);
}

/* Модальное окно записи: выбрал слот — форма сразу перед глазами */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgb(0 0 0 / 0.45);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 48px 16px 16px;
  overflow-y: auto;
  z-index: 20;
}

.modal-overlay .book-card {
  width: 100%;
  max-width: 420px;
  margin: 0;
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.modal-close {
  font: inherit;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-muted);
  border-radius: 8px;
  padding: 2px 9px;
  cursor: pointer;
  flex-shrink: 0;
}

.modal-close:hover {
  background: var(--bg-inset);
  color: var(--text);
}

h2 {
  margin: 0 0 4px;
  font-size: 18px;
}

.success-card h2 {
  color: var(--success);
}
</style>
