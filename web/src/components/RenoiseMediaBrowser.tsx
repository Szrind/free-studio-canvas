import React from "react";
import type { AssetRole, CanvasNode } from "@studio/shared";
import {
  Cloud,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music,
  Plus,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";

type RenoiseFilterKind = "all" | "image" | "video" | "audio";
type ImportCategory = "characters" | "scenes" | "props" | "audio";

interface NormalizedRenoiseMedia {
  materialRef: string;
  name: string;
  kind: "image" | "video" | "audio" | "other";
  thumbUrl?: string;
  url?: string;
  duration?: number;
}

const CATEGORY_OPTIONS: Array<{
  value: ImportCategory;
  labelZh: string;
  labelEn: string;
  role: AssetRole;
}> = [
  { value: "characters", labelZh: "角色 (C)", labelEn: "Character (C)", role: "character" },
  { value: "scenes", labelZh: "場景 (S)", labelEn: "Scene (S)", role: "scene" },
  { value: "props", labelZh: "道具 (P)", labelEn: "Prop (P)", role: "prop" },
  { value: "audio", labelZh: "音色 (A)", labelEn: "Audio (A)", role: "audio" },
];

function normalizeMaterialRef(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return `material:${Math.trunc(raw)}`;
  }
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^@/, "");
  if (!cleaned) return null;
  if (/^(material|task):[1-9]\d*$/i.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  if (/^[1-9]\d*$/.test(cleaned)) {
    return `material:${cleaned}`;
  }
  return null;
}

function normalizeKind(
  rawKind: unknown,
  mimeType: unknown,
  name: string
): "image" | "video" | "audio" | "other" {
  const k = `${String(rawKind || "")} ${String(mimeType || "")}`.toLowerCase();
  if (k.includes("audio") || /\.(wav|mp3|m4a|ogg|flac)$/i.test(name)) return "audio";
  if (k.includes("video") || /\.(mp4|mov|webm|mkv)$/i.test(name)) return "video";
  if (k.includes("image") || /\.(png|jpe?g|webp|gif)$/i.test(name)) return "image";
  return "other";
}

function firstString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function extractArrayFromContainer(obj: unknown): unknown[] {
  if (Array.isArray(obj)) return obj;
  if (!obj || typeof obj !== "object") return [];
  const rec = obj as Record<string, unknown>;
  const keys = ["items", "media", "files", "results", "materials", "data", "list", "tasks"];
  for (const key of keys) {
    const val = rec[key];
    if (Array.isArray(val)) return val;
    if (val && typeof val === "object") {
      const nested = extractArrayFromContainer(val);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

/**
 * 容錯解析 Renoise MCP search_media 回傳結構（相容 { structured, rawText }、陣列與多層容器鍵）
 */
function parseRenoiseMediaPayload(payload: unknown): NormalizedRenoiseMedia[] {
  const seen = new Set<string>();
  const normalized: NormalizedRenoiseMedia[] = [];

  let rawText = "";
  let candidate: unknown = payload;

  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    if (typeof obj.rawText === "string") {
      rawText = obj.rawText;
    }
    if (obj.structured && typeof obj.structured === "object") {
      candidate = obj.structured;
    } else if (rawText.trim().startsWith("{") || rawText.trim().startsWith("[")) {
      try {
        candidate = JSON.parse(rawText);
      } catch {
        // 保留後續純文字備援解析
      }
    }
  }

  const rawItems = extractArrayFromContainer(candidate);
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const materialRef =
      normalizeMaterialRef(rec.materialRef) ||
      normalizeMaterialRef(rec.ref) ||
      normalizeMaterialRef(rec.materialId) ||
      normalizeMaterialRef(rec.id) ||
      normalizeMaterialRef(rec.taskId);
    if (!materialRef || seen.has(materialRef)) continue;
    seen.add(materialRef);

    const name =
      firstString(rec.name, rec.title, rec.label, rec.filename, rec.fileName, rec.prompt) ||
      materialRef;
    const kind = normalizeKind(rec.kind ?? rec.type ?? rec.mediaType, rec.mimeType, name);
    const url = firstString(rec.url, rec.downloadUrl, rec.fileUrl, rec.previewUrl);
    const thumbUrl = firstString(
      rec.thumbUrl,
      rec.thumbnailUrl,
      rec.previewUrl,
      rec.coverUrl,
      kind === "image" ? url : undefined
    );
    const rawDur = rec.duration ?? rec.durationSec;
    const duration =
      typeof rawDur === "number" && Number.isFinite(rawDur) && rawDur > 0
        ? Number(rawDur.toFixed(2))
        : undefined;

    normalized.push({
      materialRef,
      name,
      kind,
      thumbUrl,
      url,
      duration,
    });
  }

  // 純文字備援：若 structured 為空，從 rawText 逐行萃取 material:<ID> / task:<ID>
  if (normalized.length === 0 && rawText.trim()) {
    const lines = rawText.split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/@?((?:material|task):[1-9]\d*)/i);
      if (!m) continue;
      const ref = m[1].toLowerCase();
      if (seen.has(ref)) continue;
      seen.add(ref);
      const cleanedName = line
        .replace(/@?(?:material|task):[1-9]\d*/gi, "")
        .replace(/^[\s\-•|:\[\]]+|[\s\-•|:\[\]]+$/g, "")
        .trim();
      const name = cleanedName || ref;
      normalized.push({
        materialRef: ref,
        name,
        kind: normalizeKind("", "", name),
      });
    }
  }

  return normalized;
}

function roleToCategory(role: AssetRole): ImportCategory {
  if (role === "scene") return "scenes";
  if (role === "prop") return "props";
  if (role === "audio") return "audio";
  return "characters";
}

export function RenoiseMediaBrowser({ compact = false }: { compact?: boolean }) {
  const {
    renoiseStatus,
    currentProjectId,
    currentEpisodeId,
    nodes,
    manifest,
    refreshProject,
    patchCanvasSafe,
    setPlatformsModalOpen,
    pushToast,
  } = useStudioStore();

  const { t } = useI18n();
  const [query, setQuery] = React.useState("");
  const [kindFilter, setKindFilter] = React.useState<RenoiseFilterKind>("all");
  const [importCategory, setImportCategory] = React.useState<ImportCategory>("characters");
  const [items, setItems] = React.useState<NormalizedRenoiseMedia[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [errorText, setErrorText] = React.useState<string | null>(null);
  const [importingRef, setImportingRef] = React.useState<string | null>(null);
  const [failedThumbs, setFailedThumbs] = React.useState<Record<string, boolean>>({});
  const [hasFetched, setHasFetched] = React.useState(false);

  const isConnected = Boolean(renoiseStatus?.connected && !renoiseStatus?.expired);

  const fetchMedia = React.useCallback(
    async (opts?: { q?: string; kind?: RenoiseFilterKind }) => {
      if (!isConnected) return;
      const targetQuery = (opts?.q ?? query).trim();
      const targetKind = opts?.kind ?? kindFilter;
      setLoading(true);
      setErrorText(null);
      try {
        const res = await api.searchRenoiseMedia({
          query: targetQuery || undefined,
          kind: targetKind === "all" ? undefined : targetKind,
          limit: 20,
        });
        setItems(parseRenoiseMediaPayload(res));
        setHasFetched(true);
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [isConnected, query, kindFilter]
  );

  React.useEffect(() => {
    if (isConnected && !hasFetched) {
      void fetchMedia();
    }
  }, [isConnected, hasFetched, fetchMedia]);

  // 檢視目前專案與本集畫布已存在的 @material:<ID>
  const registeredByMatRef = React.useMemo(() => {
    const map = new Map<string, NonNullable<typeof manifest>["assets"][number]>();
    for (const a of manifest?.assets ?? []) {
      const ref = a.externalRefs?.renoiseMaterialId;
      if (ref) map.set(ref.toLowerCase(), a);
    }
    return map;
  }, [manifest]);

  const onCanvasMatRefs = React.useMemo(() => {
    const set = new Set<string>();
    for (const n of nodes) {
      if (n.type === "asset" && n.data.externalRefs?.renoiseMaterialId) {
        set.add(n.data.externalRefs.renoiseMaterialId.toLowerCase());
      }
    }
    return set;
  }, [nodes]);

  const handleKindChange = (nextKind: RenoiseFilterKind) => {
    setKindFilter(nextKind);
    if (nextKind === "audio") {
      setImportCategory("audio");
    }
    void fetchMedia({ kind: nextKind });
  };

  const handleImportItem = async (item: NormalizedRenoiseMedia) => {
    if (!currentProjectId) return;
    setImportingRef(item.materialRef);
    try {
      const existingAsset = registeredByMatRef.get(item.materialRef);

      // 若該 @material:<ID> 已在專案資產表註冊過，直接補掛 AssetNode 至目前集數畫布（不重寫對照表）
      if (existingAsset) {
        const existingAssetNodes = nodes.filter((n) => n.type === "asset").length;
        const newNode: CanvasNode = {
          id: `node_${existingAsset.assetId}_${Date.now().toString(36).slice(-4)}`,
          type: "asset",
          position: {
            x: 60 + Math.floor(existingAssetNodes / 6) * 280,
            y: 80 + (existingAssetNodes % 6) * 160,
          },
          data: {
            label: existingAsset.label,
            assetId: existingAsset.assetId,
            assetRole: existingAsset.assetRole,
            assetCode: existingAsset.assetCode,
            mediaType:
              existingAsset.mediaType === "document" ? "image" : existingAsset.mediaType,
            filePath: existingAsset.absolutePath,
            httpUrl: existingAsset.httpUrl,
            externalRefs: existingAsset.externalRefs,
          },
        };
        const ok = await patchCanvasSafe({ upsertNodes: [newNode] });
        if (ok) {
          pushToast(
            "success",
            t(
              `已將既有素材「${existingAsset.label}」（@${item.materialRef}）掛載至本集畫布！`,
              `Mounted existing asset "${existingAsset.label}" (@${item.materialRef}) to this canvas!`
            )
          );
        }
        return;
      }

      // 合併既有對照表並加入新素材，確保 02_人設與場景資產/Renoise_素材ID對照表.json 不被單筆覆寫遺失
      const mergedMap: Record<ImportCategory, Record<string, string>> = {
        characters: {},
        scenes: {},
        props: {},
        audio: {},
      };
      for (const a of manifest?.assets ?? []) {
        const ref = a.externalRefs?.renoiseMaterialId;
        if (!ref) continue;
        const cat = roleToCategory(a.assetRole);
        mergedMap[cat][a.label] = ref;
      }

      const targetCategory: ImportCategory =
        item.kind === "audio" ? "audio" : importCategory;
      const safeLabel =
        item.name.replace(/[/\\:*?"<>|]/g, "_").slice(0, 64) || item.materialRef;
      mergedMap[targetCategory][safeLabel] = item.materialRef;

      const res = await api.importRenoiseMap(
        currentProjectId,
        mergedMap,
        true,
        currentEpisodeId
      );
      await refreshProject(currentProjectId, true, currentEpisodeId);
      pushToast(
        "success",
        res.importedCount > 0
          ? t(
              `已匯入「${safeLabel}」（@${item.materialRef}）並掛載至本集畫布！`,
              `Imported "${safeLabel}" (@${item.materialRef}) and added to this canvas!`
            )
          : t(
              `素材 @${item.materialRef} 已同步完成！`,
              `Asset @${item.materialRef} synced!`
            )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushToast("error", t(`匯入失敗：${msg}`, `Import failed: ${msg}`));
    } finally {
      setImportingRef(null);
    }
  };

  if (!isConnected) {
    return (
      <div className="chamfer-card border border-gold-border bg-gold/10 p-4 text-center space-y-3">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-gold-border bg-obsidian text-gold">
          <Cloud className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <div className="text-xs font-semibold text-gold-light">
            {renoiseStatus?.expired
              ? t("Renoise 登入憑證已過期", "Renoise session expired")
              : t("尚未連結 Renoise 雲端帳號", "Renoise account not connected")}
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {t(
              "連結官方 Renoise 帳號後，即可零扣費搜尋並一鍵將既有的 ",
              "Connect your official Renoise account to search for free and mount existing "
            )}
            <code className="font-mono-tech text-gold">@material:&lt;ID&gt;</code>
            {t(
              " 角色、場景、道具與音色直掛至目前集數畫布。",
              " characters, scenes, props, and voices directly onto this canvas."
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPlatformsModalOpen(true, "renoise")}
          className="chamfer-sm inline-flex items-center justify-center gap-1.5 bg-gold px-4 py-2 text-xs font-semibold text-obsidian hover:bg-gold-light min-h-[40px] transition-colors duration-100"
        >
          <Link2 className="h-3.5 w-3.5" />
          {t("立即連結 Renoise 帳號", "Connect Renoise Account")}
        </button>
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-2.5 text-xs" : "space-y-3 text-xs"}>
      {/* 搜尋列＋刷新 */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void fetchMedia();
        }}
        className="flex items-center gap-1.5"
      >
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              "搜尋雲端素材名稱或關鍵字（如 主角 / 古巷 / 燈籠）...",
              "Search cloud assets by name or keyword..."
            )}
            className="w-full rounded-sm border border-stroke bg-obsidian pl-8 pr-2.5 py-2 text-base sm:text-xs text-ink placeholder:text-zinc-500 focus:border-gold focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="chamfer-sm shrink-0 bg-gold px-3 py-2 text-xs font-semibold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[38px] transition-colors duration-100"
        >
          {t("搜尋", "Search")}
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => void fetchMedia()}
          title={t("重新整理雲端素材清單", "Refresh cloud media list")}
          className="chamfer-sm shrink-0 border border-stroke bg-panel p-2 text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-40 min-h-[38px] transition-colors duration-100"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </form>

      {/* 類型篩選膠囊 ＋ 匯入分類選擇 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["all", t("全部", "All")],
              ["image", t("圖片", "Images")],
              ["video", t("影片", "Videos")],
              ["audio", t("音訊", "Audio")],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => handleKindChange(val)}
              className={`chamfer-sm border px-2.5 py-1 text-[11px] font-medium transition-colors duration-100 ${
                kindFilter === val
                  ? "border-gold bg-gold text-obsidian font-semibold"
                  : "border-stroke bg-obsidian text-zinc-400 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
          <span className="shrink-0">{t("匯入分類", "Import as")}</span>
          <select
            value={importCategory}
            onChange={(e) => setImportCategory(e.target.value as ImportCategory)}
            className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelZh, opt.labelEn)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 錯誤訊息 */}
      {errorText && (
        <div className="chamfer-card flex items-start gap-2 border border-signal/70 bg-signal/10 p-2.5 text-[11px] text-ink">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-signal-bright" />
          <div className="space-y-1">
            <div>
              {t(
                `讀取 Renoise 雲端素材失敗：${errorText}`,
                `Failed to load Renoise cloud media: ${errorText}`
              )}
            </div>
            <button
              type="button"
              onClick={() => void fetchMedia()}
              className="underline text-gold hover:text-gold-light"
            >
              {t("重新嘗試", "Retry")}
            </button>
          </div>
        </div>
      )}

      {/* 列表內容 */}
      {loading && items.length === 0 ? (
        <div className="chamfer-card flex items-center justify-center gap-2 border border-stroke bg-panel py-10 text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-gold" />
          <span>
            {t(
              "正在查詢 Renoise 雲端素材庫（零扣費）...",
              "Searching Renoise cloud library ($0)..."
            )}
          </span>
        </div>
      ) : items.length === 0 ? (
        <div className="chamfer-card border border-dashed border-stroke py-8 text-center text-zinc-500 space-y-1">
          <div>
            {t(
              "目前查無符合條件的 Renoise 雲端素材。",
              "No matching Renoise cloud assets found."
            )}
          </div>
          <div className="text-[10px]">
            {t(
              "可清空關鍵字或切換類型篩選後再按刷新。",
              "Clear your search or switch the media filter, then refresh."
            )}
          </div>
        </div>
      ) : (
        <div className={compact ? "space-y-2" : "space-y-2.5"}>
          {items.map((item) => {
            const isRegistered = registeredByMatRef.has(item.materialRef);
            const isOnCanvas = onCanvasMatRefs.has(item.materialRef);
            const isImporting = importingRef === item.materialRef;

            return (
              <div
                key={item.materialRef}
                className="chamfer-sm flex items-center gap-2.5 border border-stroke bg-panel p-2.5 hover:border-gold-border transition-colors duration-100"
              >
                {/* 縮圖或類型圖示（嚴禁直接掛載 <video> 防偷吃行動流量） */}
                {item.thumbUrl && !failedThumbs[item.materialRef] ? (
                  <button
                    type="button"
                    onClick={() =>
                      useIdeaStore.getState().openLightbox({
                        url: item.thumbUrl!,
                        title: item.name,
                        subtitle: `@${item.materialRef}`,
                      })
                    }
                    title={t("點擊放大預覽", "Click to preview")}
                    className="h-14 w-14 shrink-0 overflow-hidden rounded-sm border border-stroke bg-black cursor-zoom-in hover:border-gold"
                  >
                    <img
                      src={item.thumbUrl}
                      alt={item.name}
                      loading="lazy"
                      onError={() =>
                        setFailedThumbs((prev) => ({
                          ...prev,
                          [item.materialRef]: true,
                        }))
                      }
                      className="h-full w-full object-cover"
                    />
                  </button>
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-sm border border-stroke bg-obsidian text-zinc-300">
                    {item.kind === "audio" ? (
                      <Music className="h-5 w-5 text-zinc-200" />
                    ) : item.kind === "video" ? (
                      <Film className="h-5 w-5 text-gold" />
                    ) : (
                      <ImageIcon className="h-5 w-5 text-zinc-200" />
                    )}
                  </div>
                )}

                {/* 素材資訊 */}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate font-medium text-ink" title={item.name}>
                    {item.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono-tech text-[10px] text-zinc-400">
                    <span className="rounded-sm border border-gold-border/50 bg-obsidian px-1.5 py-0.5 text-gold">
                      @{item.materialRef}
                    </span>
                    <span className="uppercase">{item.kind}</span>
                    {typeof item.duration === "number" && <span>{item.duration}s</span>}
                    {isOnCanvas && (
                      <span className="inline-flex items-center gap-0.5 rounded-sm border border-gold-border bg-gold/15 px-1.5 py-0.5 text-gold font-sans">
                        <CheckCircle2 className="h-3 w-3" />
                        {t("本集已掛", "On Canvas")}
                      </span>
                    )}
                    {!isOnCanvas && isRegistered && (
                      <span className="rounded-sm border border-stroke bg-panel-high px-1.5 py-0.5 text-zinc-200 font-sans">
                        {t("專案已建檔", "In Project")}
                      </span>
                    )}
                  </div>
                </div>

                {/* 一鍵匯入本集畫布 */}
                <button
                  type="button"
                  disabled={isImporting || !currentProjectId}
                  onClick={() => void handleImportItem(item)}
                  className={`chamfer-sm shrink-0 inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold transition-colors duration-100 min-h-[38px] disabled:opacity-40 ${
                    isOnCanvas
                      ? "border border-stroke bg-obsidian text-zinc-200 hover:border-gold-border hover:text-gold"
                      : "bg-gold text-obsidian hover:bg-gold-light"
                  }`}
                >
                  {isImporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isOnCanvas ? (
                      <>
                        <span className="sm:hidden">{t("再掛", "Add")}</span>
                        <span className="hidden sm:inline">{t("再掛一卡", "Add Again")}</span>
                      </>
                    ) : (
                      <>
                        <span className="sm:hidden">{t("匯入", "Import")}</span>
                        <span className="hidden sm:inline">{t("匯入本集畫布", "Add to Canvas")}</span>
                      </>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
