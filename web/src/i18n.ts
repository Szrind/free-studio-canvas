import { useStudioStore } from "./store";

export type UiLang = "zh-TW" | "en";

const UI_LANG_STORAGE_KEY = "free_studio_ui_lang";

export function loadInitialUiLang(): UiLang {
  try {
    const saved = localStorage.getItem(UI_LANG_STORAGE_KEY);
    if (saved === "en" || saved === "zh-TW") return saved;
    const navLang = (
      typeof navigator !== "undefined" ? navigator.language || "" : ""
    ).toLowerCase();
    if (navLang.startsWith("zh")) return "zh-TW";
    if (navLang) return "en";
  } catch {
    // ignore
  }
  return "zh-TW";
}

export function applyUiLangToDom(lang: UiLang): void {
  try {
    const root = document.documentElement;
    root.lang = lang === "en" ? "en" : "zh-Hant";
    document.title =
      lang === "en"
        ? "Free Studio Canvas | Personal AI Filmmaking Studio"
        : "Free Studio Canvas｜暗金極簡 · 個人 AI 電影工作室";
    localStorage.setItem(UI_LANG_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}

/**
 * 輕量型別安全雙語 Hook（自動偵測瀏覽器語系 ＋ 頂部一鍵 EN / 繁中切換）
 */
export function useI18n() {
  const uiLang = useStudioStore((s) => s.uiLang);
  const setUiLang = useStudioStore((s) => s.setUiLang);
  const toggleUiLang = useStudioStore((s) => s.toggleUiLang);
  const isEn = uiLang === "en";
  const t = (zh: string, en: string): string => (isEn ? en : zh);
  return { lang: uiLang, isEn, t, setUiLang, toggleUiLang };
}
