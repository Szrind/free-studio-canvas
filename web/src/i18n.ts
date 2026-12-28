import { useStudioStore } from "./store";
import {
  applyUiLangToDom,
  formatDefaultEpisodeName,
  formatFocalLengthHint,
  formatSourceTagLabel,
  getCurrentDomUiLang,
  loadInitialUiLang,
  pickUiList,
  pickUiText,
  trDom,
  type UiLang,
} from "./utils/uiLang";

export {
  applyUiLangToDom,
  formatDefaultEpisodeName,
  formatFocalLengthHint,
  formatSourceTagLabel,
  getCurrentDomUiLang,
  loadInitialUiLang,
  pickUiList,
  pickUiText,
  trDom,
  type UiLang,
};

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
