// Тема: data-theme на <html>, выбор — в localStorage, по умолчанию — системная.
// localStorage может быть заблокирован — все обращения в try/catch (иначе
// белый экран в приватном режиме).
import { ref, readonly } from "vue";

const THEME_KEY = "booking.theme";

function apply(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
}

function readSaved(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function initial(): "light" | "dark" {
  const saved = readSaved();
  if (saved === "light" || saved === "dark") return saved;
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

const current = ref<"light" | "dark">(initial());
apply(current.value);

export function useTheme() {
  function toggle() {
    current.value = current.value === "light" ? "dark" : "light";
    try {
      localStorage.setItem(THEME_KEY, current.value);
    } catch {
      // нет хранилища — выбор не переживёт перезагрузку, не беда
    }
    apply(current.value);
  }
  return { theme: readonly(current), toggle };
}
