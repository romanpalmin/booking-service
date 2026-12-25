// Сессия (токен + профиль) и тема — два реактивных синглтона без pinia:
// для прототипа хватит композаблов.

import { ref, readonly } from "vue";
import { api, getToken, setToken, setUnauthorizedHandler } from "../api/client";
import type { Me } from "../api/types";

const me = ref<Me | null>(null);
const loading = ref(true);

// 401 на защищённом вызове: гасим профиль (client.ts уже снял токен)
setUnauthorizedHandler(() => {
  me.value = null;
});

export function useSession() {
  async function fetchMe() {
    if (!getToken()) {
      me.value = null;
      loading.value = false;
      return;
    }
    try {
      me.value = await api.getAuth<Me>("/api/auth/me");
    } catch {
      me.value = null;
    } finally {
      loading.value = false;
    }
  }

  async function login(phone: string, code: string) {
    const res = await api.post<{ accessToken: string }>("/api/auth/verify", {
      phone,
      code,
    });
    setToken(res.accessToken);
    await fetchMe();
  }

  async function requestCode(phone: string) {
    return api.post<{ sent: boolean }>("/api/auth/request-code", { phone });
  }

  function logout() {
    setToken(null);
    me.value = null;
  }

  // Мутатор профиля: me — readonly, писать в него снаружи нельзя
  function setMe(next: Me) {
    me.value = next;
  }

  return {
    me: readonly(me),
    loading: readonly(loading),
    fetchMe,
    login,
    requestCode,
    logout,
    setMe,
  };
}
