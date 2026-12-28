import type { Preset } from "@studio/shared";

export function getPresetDisplayName(
  preset: Preset | undefined,
  isEn: boolean
): string {
  if (!preset) return "";
  if (isEn && preset.displayNameEn && preset.displayNameEn.trim()) {
    return preset.displayNameEn;
  }
  return preset.displayName;
}

/**
 * 將底層模型 slug（如 happywan-reference-to-video）轉換為友善易讀的顯示名稱，
 * 若有對應 preset 則擷取括號前的主名稱，否則將連字號與底線美化為 Title Case。
 */
export function formatFriendlyModelName(
  preset: Preset | undefined,
  fallbackId: string,
  isEn = false
): string {
  const fullName = getPresetDisplayName(preset, isEn);
  if (fullName) {
    const base = fullName.split("（")[0].split("(")[0].trim();
    if (base) return base;
    return fullName;
  }
  const clean = fallbackId.trim();
  if (!clean) return "";
  if (!/[-_/.]/.test(clean)) return clean;
  return clean
    .replace(/^venice\./i, "")
    .replace(/^renoise\./i, "")
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^[0-9]+(\.[0-9]+)?$/.test(part)) return part;
      if (/^(i2v|t2v|r2v|t2i|i2i|hd|4k|2k|v\d+)$/i.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

export function resolveFriendlyModelName(
  presets: Preset[],
  modelId?: string,
  presetId?: string,
  isEn = false
): string {
  const matched =
    (presetId ? presets.find((p) => p.id === presetId) : undefined) ||
    (modelId ? presets.find((p) => p.modelId === modelId) : undefined);
  return formatFriendlyModelName(matched, modelId || presetId || "", isEn);
}
