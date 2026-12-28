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

export function getCurrentDomUiLang(): UiLang {
  try {
    if (typeof document !== "undefined") {
      const l = (document.documentElement.lang || "").toLowerCase();
      if (l === "en" || l.startsWith("en-")) return "en";
      if (l.startsWith("zh")) return "zh-TW";
    }
  } catch {
    // ignore
  }
  return loadInitialUiLang();
}

export function trDom(zh: string, en: string): string {
  return getCurrentDomUiLang() === "en" ? en : zh;
}

export function pickUiText(
  isEn: boolean,
  zh: string | undefined | null,
  en?: string | null
): string {
  if (isEn && en && en.trim()) return en;
  return zh ?? "";
}

export function pickUiList(
  isEn: boolean,
  zh: string[] | undefined | null,
  en?: string[] | null
): string[] {
  if (isEn && Array.isArray(en) && en.length > 0) return en;
  return Array.isArray(zh) ? zh : [];
}

export function formatDefaultEpisodeName(
  name: string | undefined,
  isEn: boolean
): string {
  if (!name) return isEn ? "Main Canvas" : "主畫布";
  if (!isEn) return name;
  if (name === "主畫布") return "Main Canvas";
  if (name === "主畫布（總覽）" || name === "主畫布(總覽)") return "Main Canvas (Overview)";
  if (name === "第 1 集（主畫布）") return "Episode 1 (Main Canvas)";
  if (name === "預設影音創作專案") return "Default Film Project";
  return name;
}

export function formatFocalLengthHint(
  hint: string | undefined,
  isEn: boolean
): string {
  if (!hint) return "";
  if (!isEn) return hint;
  return hint.replace(/廣角|广角/g, "Wide");
}

export function formatSourceTagLabel(
  sourceTag: string | undefined,
  isEn: boolean
): string {
  if (!sourceTag) return "";
  if (!isEn) return sourceTag;
  const map: Record<string, string> = {
    "風格鎖定基準": "Style Lock Baseline",
    "範本預設": "Template Default",
    "手動編輯": "Manual Edit",
    "手動微調": "Manual Tweak",
    "AI 編導編譯": "AI Director Compiled",
    "AI 代理改寫": "AI Agent Rewrite",
    "復刻結構初始化": "Replication Scaffold",
    "想法演變編譯": "Idea Evolution Compiled",
    "靈感演變編譯": "Idea Evolution Compiled",
    "分鏡運鏡卡": "Camera Motion Card",
  };
  return map[sourceTag] ?? sourceTag;
}

