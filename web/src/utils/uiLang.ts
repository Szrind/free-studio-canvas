export type UiLang = "zh-TW" | "en";

export const UI_LANG_STORAGE_KEY = "free_studio_ui_lang";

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
