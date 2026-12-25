<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { api } from "../api/client";
import { useSession } from "../stores/session";
import {
  WEEKDAYS,
  humanDay,
  minutesToTime,
  moscowDayKey,
  moscowTime,
  type DaySchedule,
  type Me,
} from "../api/types";

const { me, fetchMe, setMe } = useSession();

// ---- Регистрация бизнеса (шаг 1) ----
const regName = ref("");
const regError = ref("");
const regBusy = ref(false);
// Профиль: ТЗ п.1 — имя и фамилия при регистрации админа
const profile = reactive({ firstName: "", lastName: "" });
const profileError = ref("");

const needProfile = computed(
  () => !!me.value && (me.value.firstName === "" || me.value.lastName === ""),
);
const needBusiness = computed(() => !!me.value && !me.value.business);

async function saveProfile() {
  profileError.value = "";
  try {
    const updated = await api.putAuth<Me>("/api/auth/profile", {
      firstName: profile.firstName,
      lastName: profile.lastName,
    });
    setMe(updated); // me — readonly: обновляем через мутатор, не Object.assign
  } catch (e) {
    profileError.value = e instanceof Error ? e.message : "Ошибка";
  }
}

async function registerBusiness() {
  regError.value = "";
  regBusy.value = true;
  try {
    await api.postAuth("/api/business/register", {
      name: regName.value || undefined,
    });
    await fetchMe();
  } catch (e) {
    regError.value = e instanceof Error ? e.message : "Ошибка";
  } finally {
    regBusy.value = false;
  }
}

// ---- Расписание (шаг 2) ----
type Row = DaySchedule & { key: number };
const rows = ref<Row[]>([]);
const scheduleError = ref("");
const scheduleBusy = ref(false);
const scheduleSaved = ref(false);
let rowSeq = 0;

function addRow() {
  rows.value.push({
    key: rowSeq++,
    weekday: 1,
    startMinutes: 600,
    endMinutes: 1080,
    format: "INDIVIDUAL",
    capacity: 1,
  });
}

function removeRow(key: number) {
  rows.value = rows.value.filter((r) => r.key !== key);
}

function onFormatChange(row: Row) {
  if (row.format === "INDIVIDUAL") row.capacity = 1;
}

onMounted(async () => {
  await fetchMe();
  // Профиль предзаполняем тем, что есть
  if (me.value) {
    profile.firstName = me.value.firstName;
    profile.lastName = me.value.lastName;
  }
  if (me.value?.business) {
    const days = await api.getAuth<DaySchedule[]>("/api/business/schedule");
    rows.value = days.map((d) => ({ ...d, key: rowSeq++ }));
  }
  if (rows.value.length === 0) addRow();
});

async function saveSchedule() {
  scheduleError.value = "";
  scheduleSaved.value = false;
  scheduleBusy.value = true;
  try {
    const days: DaySchedule[] = rows.value.map(({ key: _key, ...d }) => d);
    const res = await api.putAuth<{ materialized: number }>(
      "/api/business/schedule",
      { days },
    );
    scheduleSaved.value = true;
    scheduleMaterialized.value = res.materialized;
    setTimeout(() => (scheduleSaved.value = false), 4000);
  } catch (e) {
    scheduleError.value = e instanceof Error ? e.message : "Ошибка";
  } finally {
    scheduleBusy.value = false;
  }
}

const scheduleMaterialized = ref(0);

const bookingLink = computed(() =>
  me.value?.business
    ? `${window.location.origin}/b/${me.value.business.publicSlug}`
    : "",
);

async function copyLink() {
  await navigator.clipboard.writeText(bookingLink.value);
}

// ---- Кто записан (ТЗ п.3: владелец видит записи своего бизнеса) ----
interface AdminBooking {
  id: string;
  status: "ACTIVE" | "CANCELLED";
  createdAt: string;
  cancelledAt: string | null;
  client: { firstName: string; lastName: string; phone: string };
  slot: {
    startsAt: string;
    endsAt: string;
    format: "INDIVIDUAL" | "GROUP";
    capacity: number;
    booked: number;
  };
}

const adminBookings = ref<AdminBooking[]>([]);
const bookingsLoading = ref(false);
const bookingsError = ref("");
const bookingsLoaded = ref(false);

async function loadBookings() {
  bookingsLoading.value = true;
  bookingsError.value = "";
  try {
    adminBookings.value = await api.getAuth<AdminBooking[]>(
      "/api/business/bookings",
    );
    bookingsLoaded.value = true;
  } catch (e) {
    bookingsError.value = e instanceof Error ? e.message : "Ошибка";
  } finally {
    bookingsLoading.value = false;
  }
}

// Номер строки в рамках слота: только ACTIVE, по порядку записи
// («групповой (1 из 3)» захардкоженный был враньём — ревьюер поймал на живой группе)
function groupPosition(b: AdminBooking, list: AdminBooking[]): number {
  const sameSlot = list.filter(
    (x) => x.slot.startsAt === b.slot.startsAt && x.status === "ACTIVE",
  );
  return sameSlot.findIndex((x) => x.id === b.id) + 1;
}

// Активные записи на будущие даты — наверх, отменённые и прошлые — вниз
const activeBookings = computed(() =>
  adminBookings.value.filter(
    (b) =>
      b.status === "ACTIVE" && new Date(b.slot.startsAt).getTime() > Date.now(),
  ),
);
const pastOrCancelled = computed(() =>
  adminBookings.value.filter(
    (b) =>
      b.status === "CANCELLED" ||
      new Date(b.slot.startsAt).getTime() <= Date.now(),
  ),
);
</script>

<template>
  <div>
    <!-- Шаг 0: имя/фамилия (ТЗ п.1) -->
    <div v-if="needProfile" class="card" style="margin-bottom: 16px">
      <h2>Профиль</h2>
      <p class="muted">
        Укажите имя и фамилию — они видны клиентам при записи.
      </p>
      <div class="profile-row">
        <div class="field">
          <label for="fn">Имя</label>
          <input id="fn" v-model="profile.firstName" maxlength="60" />
        </div>
        <div class="field">
          <label for="ln">Фамилия</label>
          <input id="ln" v-model="profile.lastName" maxlength="60" />
        </div>
      </div>
      <button
        class="btn"
        :disabled="!profile.firstName || !profile.lastName"
        @click="saveProfile"
      >
        Сохранить
      </button>
      <p v-if="profileError" class="error-text">{{ profileError }}</p>
    </div>

    <!-- Шаг 1: регистрация бизнеса -->
    <div v-if="needBusiness" class="card" style="margin-bottom: 16px">
      <h2>Мой бизнес</h2>
      <p class="muted">
        Название — необязательно, по нему клиенты увидят ваш календарь.
      </p>
      <div class="field">
        <label for="bname">Название бизнеса</label>
        <input
          id="bname"
          v-model="regName"
          maxlength="120"
          placeholder="Студия танцев"
        />
      </div>
      <button class="btn" :disabled="regBusy" @click="registerBusiness">
        Создать календарь
      </button>
      <p v-if="regError" class="error-text">{{ regError }}</p>
    </div>

    <!-- Шаг 2: расписание и ссылка -->
    <template v-if="me?.business">
      <div class="card" style="margin-bottom: 16px">
        <h2>Расписание</h2>
        <p class="muted">
          Рабочие окна по дням недели. Слоты — 60 минут, расписание
          материализуется на 30 дней вперёд.
        </p>

        <div v-for="row in rows" :key="row.key" class="sched-row">
          <select v-model="row.weekday" class="wd">
            <option v-for="(label, idx) in WEEKDAYS" :key="idx" :value="idx">
              {{ label }}
            </option>
          </select>
          <select v-model="row.startMinutes" class="time">
            <option
              v-for="m in Array.from({ length: 24 }, (_, i) => i * 60)"
              :key="m"
              :value="m"
            >
              {{ minutesToTime(m) }}
            </option>
          </select>
          <span class="muted">—</span>
          <select v-model="row.endMinutes" class="time">
            <option
              v-for="m in Array.from({ length: 24 }, (_, i) => (i + 1) * 60)"
              :key="m"
              :value="m"
            >
              {{ minutesToTime(m) }}
            </option>
          </select>
          <select
            v-model="row.format"
            class="fmt"
            @change="onFormatChange(row)"
          >
            <option value="INDIVIDUAL">Индивидуальный</option>
            <option value="GROUP">Групповой</option>
          </select>
          <template v-if="row.format === 'GROUP'">
            <input
              v-model.number="row.capacity"
              type="number"
              min="1"
              max="100"
              class="cap"
            />
            <span class="muted">мест</span>
          </template>
          <button class="btn secondary del" @click="removeRow(row.key)">
            ✕
          </button>
        </div>

        <button class="btn secondary" style="margin-top: 8px" @click="addRow">
          + Добавить день
        </button>
        <div style="margin-top: 16px">
          <button
            class="btn"
            :disabled="scheduleBusy || rows.length === 0"
            @click="saveSchedule"
          >
            Сохранить расписание
          </button>
          <span v-if="scheduleSaved" class="saved">
            Сохранено: слотов на 30 дней — {{ scheduleMaterialized }}</span
          >
        </div>
        <p v-if="scheduleError" class="error-text">{{ scheduleError }}</p>
      </div>

      <div class="card">
        <h2>Ссылка для клиентов</h2>
        <p class="muted">
          По этой ссылке клиент видит свободные слоты и записывается — без
          регистрации.
        </p>
        <div class="link-row">
          <code class="link">{{ bookingLink }}</code>
          <button class="btn secondary" @click="copyLink">Копировать</button>
          <a class="btn" :href="`/b/${me.business.publicSlug}`" target="_blank"
            >Открыть</a
          >
        </div>
      </div>

      <!-- Кто записан -->
      <div class="card" style="margin-top: 16px">
        <div class="bookings-head">
          <h2>Кто записан</h2>
          <button
            class="btn secondary"
            :disabled="bookingsLoading"
            @click="loadBookings"
          >
            {{ bookingsLoading ? "Загружаю…" : "Показать" }}
          </button>
        </div>
        <p
          v-if="
            !bookingsLoaded &&
            !bookingsError &&
            adminBookings.length === 0 &&
            !bookingsLoading
          "
          class="muted"
        >
          Нажмите «Показать», чтобы увидеть записи клиентов.
        </p>
        <p
          v-else-if="
            bookingsLoaded && adminBookings.length === 0 && !bookingsLoading
          "
          class="muted"
        >
          Записей пока нет — по ссылке календаря ещё никто не записался.
        </p>
        <p v-if="bookingsError" class="error-text">{{ bookingsError }}</p>

        <template v-if="adminBookings.length > 0">
          <h3 v-if="activeBookings.length > 0" class="sub">Предстоящие</h3>
          <div v-for="b in activeBookings" :key="b.id" class="admin-booking">
            <div class="ab-when">
              <strong>{{ humanDay(moscowDayKey(b.slot.startsAt)) }}</strong>
              <span
                >{{ moscowTime(b.slot.startsAt) }}–{{
                  moscowTime(b.slot.endsAt)
                }}</span
              >
            </div>
            <div class="ab-who">
              <strong>{{ b.client.firstName }} {{ b.client.lastName }}</strong>
              <span class="muted">{{ b.client.phone }}</span>
              <span
                class="badge"
                :class="b.slot.format === 'GROUP' ? 'group' : 'individual'"
              >
                {{
                  b.slot.format === "GROUP"
                    ? `групповой (${groupPosition(b, activeBookings)} из ${b.slot.capacity})`
                    : "индивидуальный"
                }}
              </span>
            </div>
          </div>

          <h3 v-if="pastOrCancelled.length > 0" class="sub">
            Прошедшие и отменённые
          </h3>
          <div
            v-for="b in pastOrCancelled"
            :key="b.id"
            class="admin-booking past"
          >
            <div class="ab-when">
              <strong>{{ humanDay(moscowDayKey(b.slot.startsAt)) }}</strong>
              <span
                >{{ moscowTime(b.slot.startsAt) }}–{{
                  moscowTime(b.slot.endsAt)
                }}</span
              >
            </div>
            <div class="ab-who">
              <strong>{{ b.client.firstName }} {{ b.client.lastName }}</strong>
              <span class="muted">{{ b.client.phone }}</span>
              <span v-if="b.status === 'CANCELLED'" class="badge cancelled"
                >отменена</span
              >
            </div>
          </div>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.profile-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap; /* 320/375px: поля переносятся, а не выталкивают страницу */
}

.profile-row .field {
  flex: 1 1 140px;
  min-width: 0;
}

h2 {
  margin: 0 0 6px;
  font-size: 18px;
}

.sched-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-wrap: wrap;
}

.sched-row select,
.sched-row input {
  font: inherit;
  padding: 7px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text);
}

.wd {
  width: 90px;
}

.time {
  width: 90px;
}

.fmt {
  width: 170px;
}

.cap {
  width: 70px;
}

.del {
  padding: 6px 10px;
}

.saved {
  color: var(--success);
  font-size: 13px;
  margin-left: 10px;
}

.link-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.link {
  background: var(--bg-inset);
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13px;
  word-break: break-all;
}

.link-row .btn {
  text-decoration: none;
  display: inline-block;
}

.bookings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.sub {
  font-size: 14px;
  color: var(--text-muted);
  margin: 14px 0 8px;
}

.admin-booking {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.admin-booking:last-child {
  border-bottom: none;
}

.admin-booking.past {
  opacity: 0.6;
}

.ab-when {
  display: flex;
  gap: 8px;
  align-items: baseline;
  min-width: 200px;
}

.ab-who {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
</style>
