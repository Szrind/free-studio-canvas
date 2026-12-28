import React from "react";
import type {
  ImageAspectRatio,
  KeyframeQuoteResponse,
  ShotKeyframeTake,
  StoryboardPayload,
  StoryboardShot,
} from "@studio/shared";
import {
  AlertTriangle,
  Calculator,
  Check,
  CheckSquare,
  Edit3,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Square,
  X,
  ZoomIn,
} from "lucide-react";
import { api } from "../../api";
import { useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { getPresetDisplayName } from "../../utils/modelDisplay";

interface StoryboardKeyframeWallProps {
  projectId: string;
  ideaId: string;
  ideaRevision: number;
  storyboard: StoryboardPayload;
}

const ASPECT_RATIOS: ImageAspectRatio[] = [
  "21:9",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "1:1",
];

function getAspectClass(ratio: ImageAspectRatio): string {
  switch (ratio) {
    case "21:9":
      return "aspect-[21/9]";
    case "16:9":
      return "aspect-video";
    case "9:16":
      return "aspect-[9/16]";
    case "4:3":
      return "aspect-[4/3]";
    case "3:4":
      return "aspect-[3/4]";
    case "3:2":
      return "aspect-[3/2]";
    case "2:3":
      return "aspect-[2/3]";
    case "1:1":
      return "aspect-square";
  }
}

function isPortraitRatio(ratio: ImageAspectRatio): boolean {
  return ratio === "9:16" || ratio === "3:4" || ratio === "2:3";
}

function resolveActiveKeyframe(shot: StoryboardShot): ShotKeyframeTake | null {
  const list = shot.keyframes ?? [];
  if (list.length === 0) return null;
  if (shot.selectedKeyframeId) {
    const hit = list.find((k) => k.keyframeId === shot.selectedKeyframeId);
    if (hit) return hit;
  }
  return list[list.length - 1] ?? null;
}

/**
 * 分鏡視覺首幀牆（StoryboardKeyframeWall — 黑金機密終端版）
 * - 支援 8 種畫幅比例即時切換預覽框架
 * - 支援 Renoise / Venice Seedream 5.5 與 1k/2k、資產參考圖掛載
 * - 強制兩段式防呆（免費試算報價＋編譯提示詞預覽 → 確認生成），支援單鏡重繪、多版本切換與一鍵鋪上 I2V 畫布
 */
export function StoryboardKeyframeWall({
  projectId,
  ideaId,
  ideaRevision,
  storyboard,
}: StoryboardKeyframeWallProps) {
  const { activeClipFilter, refreshCurrentBundle, openLightbox } = useIdeaStore();
  const { currentEpisodeId, revision, presets, refreshProject, pushToast } = useStudioStore();
  const { t, isEn } = useI18n();

  const formatModelName = (modelId: string) => {
    const matched = presets.find((p) => p.modelId === modelId || p.id === modelId);
    return getPresetDisplayName(matched, isEn) || modelId;
  };

  const initialRatio = React.useMemo<ImageAspectRatio>(() => {
    const r = storyboard.styleBible.aspectRatio;
    return ASPECT_RATIOS.includes(r) ? r : "21:9";
  }, [storyboard.styleBible.aspectRatio]);

  const [aspectRatio, setAspectRatio] = React.useState<ImageAspectRatio>(initialRatio);
  const [provider, setProvider] = React.useState<"renoise" | "venice">("renoise");
  const [resolution, setResolution] = React.useState<"1k" | "2k">("1k");
  const [includeMatchedRefs, setIncludeMatchedRefs] = React.useState(true);
  const [selectedShotIds, setSelectedShotIds] = React.useState<string[]>([]);
  const [customPrompts, setCustomPrompts] = React.useState<Record<string, string>>({});
  const [editingPromptShotId, setEditingPromptShotId] = React.useState<string | null>(null);

  const [quoting, setQuoting] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [selectingKeyId, setSelectingKeyId] = React.useState<string | null>(null);
  const [quotePreview, setQuotePreview] = React.useState<{
    shotIds: string[];
    quote: KeyframeQuoteResponse;
  } | null>(null);

  const visibleShots = React.useMemo(() => {
    if (activeClipFilter === "ALL") return storyboard.shots;
    return storyboard.shots.filter((s) => s.clipId === activeClipFilter);
  }, [storyboard.shots, activeClipFilter]);

  const generatedCount = React.useMemo(
    () => storyboard.shots.filter((s) => (s.keyframes?.length ?? 0) > 0).length,
    [storyboard.shots]
  );

  const toggleSelectShot = (shotId: string) => {
    setSelectedShotIds((prev) => {
      if (prev.includes(shotId)) return prev.filter((id) => id !== shotId);
      if (prev.length >= 12) {
        pushToast(
          "warn",
          t(
            "單批首幀生成上限為 12 鏡，請分批選取",
            "Batch limit is 12 shots per quote—please select in batches"
          )
        );
        return prev;
      }
      return [...prev, shotId];
    });
  };

  const handleSelectAll = () => {
    const ids = visibleShots.slice(0, 12).map((s) => s.shotId);
    setSelectedShotIds(ids);
    if (visibleShots.length > 12) {
      pushToast(
        "info",
        t(
          "單批上限 12 鏡，已先選取前 12 鏡",
          "Batch limit is 12—selected the first 12 shots"
        )
      );
    }
  };

  const handleSelectMissing = () => {
    const missing = visibleShots
      .filter((s) => (s.keyframes?.length ?? 0) === 0)
      .slice(0, 12)
      .map((s) => s.shotId);
    setSelectedShotIds(missing);
    if (missing.length === 0) {
      pushToast(
        "info",
        t(
          "目前範圍內全部分鏡皆已有首幀圖",
          "All shots in the current filter already have keyframes"
        )
      );
    }
  };

  const handleRequestQuote = async (targetIds: string[]) => {
    const cleanIds = targetIds.slice(0, 12);
    if (cleanIds.length === 0) {
      pushToast(
        "warn",
        t(
          "請先勾選至少 1 顆鏡次再試算報價",
          "Select at least 1 shot before requesting a free quote"
        )
      );
      return;
    }
    setQuoting(true);
    try {
      const relevantCustom: Record<string, string> = {};
      for (const id of cleanIds) {
        const txt = customPrompts[id]?.trim();
        if (txt) relevantCustom[id] = txt;
      }
      const quote = await api.quoteShotKeyframes(projectId, ideaId, {
        shotIds: cleanIds,
        aspectRatio,
        provider,
        resolution,
        includeMatchedRefs,
        ...(Object.keys(relevantCustom).length > 0
          ? { customPrompts: relevantCustom }
          : {}),
      });
      setQuotePreview({ shotIds: cleanIds, quote });
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setQuoting(false);
    }
  };

  const handleConfirmGenerate = async () => {
    if (!quotePreview || generating) return;
    setGenerating(true);
    try {
      const relevantCustom: Record<string, string> = {};
      for (const id of quotePreview.shotIds) {
        const txt = customPrompts[id]?.trim();
        if (txt) relevantCustom[id] = txt;
      }
      const res = await api.generateShotKeyframes(projectId, ideaId, {
        shotIds: quotePreview.shotIds,
        aspectRatio,
        provider,
        resolution,
        includeMatchedRefs,
        expectedIdeaRevision: ideaRevision,
        ...(Object.keys(relevantCustom).length > 0
          ? { customPrompts: relevantCustom }
          : {}),
      });
      setQuotePreview(null);
      await refreshCurrentBundle(projectId);
      const costHint =
        typeof res.totalCreditsCharged === "number"
          ? t(
              `（消耗 ${res.totalCreditsCharged} 積分）`,
              ` (${res.totalCreditsCharged} credits used)`
            )
          : typeof res.totalEstimatedUsd === "number"
          ? t(
              `（預估 $${res.totalEstimatedUsd.toFixed(3)} USD）`,
              ` (est. $${res.totalEstimatedUsd.toFixed(3)} USD)`
            )
          : "";
      pushToast(
        "success",
        t(
          `已完成 ${res.generated.length} 鏡首幀圖生成並自動設為當前定選${costHint}！`,
          `Generated ${res.generated.length} keyframe${res.generated.length > 1 ? "s" : ""} and set as active takes${costHint}!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleSelectVersion = async (shotId: string, keyframeId: string) => {
    setSelectingKeyId(keyframeId);
    try {
      await api.selectShotKeyframe(projectId, ideaId, shotId, keyframeId);
      await refreshCurrentBundle(projectId);
      pushToast(
        "info",
        t("已切換該鏡定選首幀版本", "Switched active keyframe version")
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSelectingKeyId(null);
    }
  };

  const handleExportToCanvas = async () => {
    if (exporting) return;
    const shotsWithKf = visibleShots.filter((s) => (s.keyframes?.length ?? 0) > 0);
    const chosenWithKf =
      selectedShotIds.length > 0
        ? shotsWithKf.filter((s) => selectedShotIds.includes(s.shotId))
        : shotsWithKf;

    if (chosenWithKf.length === 0) {
      pushToast(
        "warn",
        t(
          "尚無已生成首幀的鏡次可鋪上畫布，請先生成首幀圖",
          "No generated keyframes available to send to canvas yet"
        )
      );
      return;
    }

    setExporting(true);
    try {
      const res = await api.exportKeyframesToCanvas(projectId, ideaId, {
        expectedRevision: revision,
        episodeId: currentEpisodeId,
        shotIds: chosenWithKf.map((s) => s.shotId),
      });
      await refreshProject(projectId, true, currentEpisodeId);
      pushToast(
        "success",
        t(
          `已將 ${chosenWithKf.length} 張定選首幀鋪上本集畫布（新增 ${res.createdNodeIds.length} 個首幀資產節點，零扣費）！`,
          `Placed ${chosenWithKf.length} selected keyframe${chosenWithKf.length > 1 ? "s" : ""} on canvas (${res.createdNodeIds.length} new asset nodes, 0 cost)!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const gridColsClass = isPortraitRatio(aspectRatio)
    ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <div className="space-y-3 text-xs">
      {/* 頂部首幀牆控制面板 */}
      <div className="chamfer-card border border-gold-border/70 bg-panel p-3 space-y-3">
        {/* 第 1 排：8 種畫幅比例自選條 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-bold text-gold shrink-0">
              {t("畫幅比例：", "Aspect Ratio: ")}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {ASPECT_RATIOS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setAspectRatio(r);
                    setQuotePreview(null);
                  }}
                  className={`chamfer-sm border px-2 py-1 font-mono-tech text-[11px] font-semibold transition-colors ${
                    aspectRatio === r
                      ? "border-gold bg-gold text-obsidian"
                      : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <span className="font-mono-tech text-[11px] text-zinc-400">
            {t("進度：", "Progress: ")}
            <strong className="text-gold">{generatedCount}</strong> / {storyboard.shots.length}{" "}
            {t("鏡已生圖", "rendered")}
          </span>
        </div>

        {/* 第 2 排：引擎 × 解析度 × 參考圖開關 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke/80 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex border border-stroke bg-obsidian p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setProvider("renoise");
                  setQuotePreview(null);
                }}
                className={`chamfer-sm px-2.5 py-1 font-semibold transition-colors ${
                  provider === "renoise"
                    ? "bg-gold text-obsidian"
                    : "text-zinc-400 hover:text-ink"
                }`}
              >
                {t(
                  "Renoise Seedream 5.5 (7積分/張)",
                  "Renoise Seedream 5.5 (7 cr/img)"
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setProvider("venice");
                  setQuotePreview(null);
                }}
                className={`chamfer-sm px-2.5 py-1 font-semibold transition-colors ${
                  provider === "venice"
                    ? "bg-ink text-obsidian"
                    : "text-zinc-400 hover:text-ink"
                }`}
              >
                {t(
                  "Venice Seedream 5.5 ($0.04/張)",
                  "Venice Seedream 5.5 ($0.04/img)"
                )}
              </button>
            </div>

            <div className="inline-flex border border-stroke bg-obsidian p-0.5 font-mono-tech text-[11px]">
              {(["1k", "2k"] as const).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => {
                    setResolution(res);
                    setQuotePreview(null);
                  }}
                  className={`px-2 py-1 uppercase transition-colors ${
                    resolution === res
                      ? "bg-gold text-obsidian font-bold"
                      : "text-zinc-400 hover:text-ink"
                  }`}
                >
                  {res}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeMatchedRefs}
                onChange={(e) => {
                  setIncludeMatchedRefs(e.target.checked);
                  setQuotePreview(null);
                }}
                className="accent-gold"
              />
              {t("自動帶入綁定資產參考圖", "Attach matched asset refs")}
            </label>
          </div>
        </div>

        {/* 第 3 排：批次勾選 ＋ 免費試算報價 ＋ 鋪上畫布 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke/80 pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSelectAll}
              className="chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold"
            >
              {t("全選 (上限12)", "Select All (max 12)")}
            </button>
            <button
              type="button"
              onClick={handleSelectMissing}
              className="chamfer-sm border border-gold-border/70 bg-gold/10 px-2.5 py-1.5 text-[11px] font-semibold text-gold hover:bg-gold/20"
            >
              {t("僅選未生圖", "Select Missing")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedShotIds([]);
                setQuotePreview(null);
              }}
              className="chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-[11px] text-zinc-400 hover:text-ink"
            >
              {t("取消全選", "Clear")}
            </button>
            <span className="font-mono-tech text-[11px] text-gold px-1">
              {t(
                `已選 ${selectedShotIds.length} 鏡`,
                `${selectedShotIds.length} selected`
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={quoting || generating || selectedShotIds.length === 0}
              onClick={() => void handleRequestQuote(selectedShotIds)}
              className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-3.5 py-2 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[38px] transition-colors"
            >
              {quoting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Calculator className="h-3.5 w-3.5" />
              )}
              {t(
                `免費試算報價 (${selectedShotIds.length})`,
                `Free Quote (${selectedShotIds.length})`
              )}
            </button>

            <button
              type="button"
              disabled={exporting || generatedCount === 0}
              onClick={() => void handleExportToCanvas()}
              className="chamfer-sm inline-flex items-center gap-1.5 border border-gold-border bg-obsidian px-3 py-2 text-xs font-semibold text-gold-light hover:bg-gold/15 disabled:opacity-40 min-h-[38px] transition-colors"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Layers className="h-3.5 w-3.5" />
              )}
              {t("將選定首幀鋪上畫布 (I2V)", "Place Selected on Canvas (I2V)")}
            </button>
          </div>
        </div>
      </div>

      {/* 兩段防呆：免費試算報價與編譯提示詞確認面板 */}
      {quotePreview && (
        <div className="chamfer-card gold-border-glow border-2 border-gold bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke pb-2.5">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-bold text-gold">
                <Sparkles className="h-4 w-4" />
                {t(
                  `首幀批次生成報價確認（共 ${quotePreview.quote.items.length} 張）`,
                  `Keyframe Batch Quote Confirmation (${quotePreview.quote.items.length} images)`
                )}
              </div>
              <div className="font-mono-tech text-[11px] text-zinc-400">
                {t("引擎：", "Engine: ")}
                {quotePreview.quote.provider.toUpperCase()} ·{" "}
                {formatModelName(quotePreview.quote.modelId)} · {quotePreview.quote.aspectRatio} ·{" "}
                {quotePreview.quote.resolution}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="chamfer-sm border border-gold-border bg-gold/15 px-3 py-1.5 text-right">
                <div className="text-[10px] text-zinc-300">
                  {t("預估總消耗", "Estimated Total")}
                </div>
                <div className="font-mono-tech text-sm font-bold text-gold">
                  {typeof quotePreview.quote.totalCredits === "number"
                    ? t(
                        `${quotePreview.quote.totalCredits} 積分`,
                        `${quotePreview.quote.totalCredits} credits`
                      )
                    : typeof quotePreview.quote.totalUsd === "number"
                    ? `$${quotePreview.quote.totalUsd.toFixed(4)} USD`
                    : t("試算完成", "Quoted")}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuotePreview(null)}
                className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {quotePreview.quote.warnings.length > 0 && (
            <div className="border border-gold-border/60 bg-gold/10 p-2.5 space-y-1 text-[11px] text-ink">
              {quotePreview.quote.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gold" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
            {quotePreview.quote.items.map((item) => (
              <div
                key={item.shotId}
                className="border border-stroke bg-obsidian p-2.5 space-y-1 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-tech font-bold text-gold">
                    {item.shotNumber} · {item.aspectRatio}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.refLabels.length > 0 && (
                      <span className="border border-stroke bg-panel px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {t("參考：", "Refs: ")}
                        {item.refLabels.join(t("、", ", "))}
                      </span>
                    )}
                    <span className="font-mono-tech text-[10px] text-gold">
                      {typeof item.estimatedCredits === "number"
                        ? t(`${item.estimatedCredits} 積分`, `${item.estimatedCredits} cr`)
                        : typeof item.estimatedUsd === "number"
                        ? `$${item.estimatedUsd.toFixed(3)}`
                        : ""}
                    </span>
                  </div>
                </div>
                <p className="text-zinc-300 leading-relaxed whitespace-pre-wrap">
                  {item.compiledPrompt}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-stroke">
            <button
              type="button"
              onClick={() => setQuotePreview(null)}
              className="chamfer-sm border border-stroke bg-panel px-3.5 py-2 text-xs text-zinc-300 hover:text-ink"
            >
              {t("取消返回", "Cancel")}
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleConfirmGenerate()}
              className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
            >
              {generating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              {generating
                ? t("正在生成選定首幀...", "Generating keyframes...")
                : t("確認生成選定首幀", "Confirm & Generate Keyframes")}
            </button>
          </div>
        </div>
      )}

      {/* 視覺首幀牆網格 */}
      {visibleShots.length === 0 ? (
        <div className="chamfer-card border border-dashed border-stroke py-12 text-center text-zinc-500">
          {t("目前篩選條件下無分鏡可預覽。", "No shots match the current filter.")}
        </div>
      ) : (
        <div className={`grid ${gridColsClass} gap-3`}>
          {visibleShots.map((shot) => {
            const isSelected = selectedShotIds.includes(shot.shotId);
            const kfs = shot.keyframes ?? [];
            const activeKf = resolveActiveKeyframe(shot);
            const isPromptOpen = editingPromptShotId === shot.shotId;
            const customPromptVal = customPrompts[shot.shotId] ?? "";

            return (
              <div
                key={shot.shotId}
                className={`chamfer-card flex flex-col justify-between overflow-hidden border transition-all ${
                  isSelected
                    ? "border-gold bg-gold/5 gold-border-glow"
                    : "border-stroke bg-panel hover:border-gold-border/80"
                }`}
              >
                <div>
                  {/* 卡片頂欄：勾選框 + 鏡號 + Clip + 秒數 */}
                  <div className="flex items-center justify-between gap-2 border-b border-stroke bg-obsidian/70 px-2.5 py-2">
                    <button
                      type="button"
                      onClick={() => toggleSelectShot(shot.shotId)}
                      className="flex items-center gap-1.5 min-w-0 text-left"
                    >
                      {isSelected ? (
                        <CheckSquare className="h-4 w-4 text-gold shrink-0" />
                      ) : (
                        <Square className="h-4 w-4 text-zinc-500 shrink-0" />
                      )}
                      <span className="font-mono-tech font-bold text-gold">
                        {shot.shotNumber}
                      </span>
                      <span className="font-mono-tech text-[10px] text-zinc-400">
                        {shot.clipId}
                      </span>
                      <span className="truncate text-[11px] text-zinc-300">
                        {shot.shotSize}
                      </span>
                    </button>
                    <span className="font-mono-tech text-[10px] text-zinc-400 shrink-0">
                      {shot.durationSec}s
                    </span>
                  </div>

                  {/* 依所選畫幅比例顯示之首幀預覽框 */}
                  <div
                    className={`relative w-full overflow-hidden border-b border-stroke bg-obsidian ${getAspectClass(
                      aspectRatio
                    )}`}
                  >
                    {activeKf ? (
                      <>
                        <img
                          src={activeKf.httpUrl}
                          alt={t(
                            `${shot.shotNumber} 首幀預演`,
                            `${shot.shotNumber} keyframe preview`
                          )}
                          loading="lazy"
                          onClick={() =>
                            openLightbox({
                              url: activeKf.httpUrl,
                              title: `${shot.shotNumber}${t("（", " (")}${shot.clipId} · ${activeKf.aspectRatio}${t("）", ")")}`,
                              subtitle: `${activeKf.provider.toUpperCase()} · ${formatModelName(activeKf.modelId)}`,
                            })
                          }
                          className="h-full w-full object-cover cursor-zoom-in"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            openLightbox({
                              url: activeKf.httpUrl,
                              title: `${shot.shotNumber}${t("（", " (")}${shot.clipId} · ${activeKf.aspectRatio}${t("）", ")")}`,
                              subtitle: activeKf.prompt.slice(0, 120),
                            })
                          }
                          title={t("放大檢視首幀原圖", "Zoom in to inspect full keyframe")}
                          className="chamfer-sm absolute top-1.5 right-1.5 border border-gold-border bg-black/80 p-1.5 text-gold hover:bg-gold hover:text-obsidian transition-colors"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                        <div className="pointer-events-none absolute bottom-1.5 left-1.5 border border-stroke bg-black/80 px-1.5 py-0.5 font-mono-tech text-[9px] text-gold">
                          {activeKf.aspectRatio} · {activeKf.provider.toUpperCase()}
                        </div>
                      </>
                    ) : (
                      <div
                        onClick={() => toggleSelectShot(shot.shotId)}
                        className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center cursor-pointer hover:bg-panel-high/50 transition-colors"
                      >
                        <ImageIcon className="h-5 w-5 text-zinc-600" />
                        <div className="font-mono-tech text-[10px] text-zinc-500">
                          {aspectRatio} {t("尚未生圖", "not rendered")}
                        </div>
                        <p className="text-[10px] text-zinc-400 line-clamp-2 max-w-[90%]">
                          {shot.openingFrame ||
                            shot.mainAction ||
                            t(
                              "點擊勾選並試算生成首幀",
                              "Click to select and quote a keyframe"
                            )}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* 首幀描述與版本切換列 */}
                  <div className="p-2.5 space-y-2">
                    <p className="text-[11px] text-zinc-300 leading-relaxed line-clamp-2">
                      {shot.openingFrame ||
                        shot.mainAction ||
                        t("（尚無首幀畫面描述）", "(No opening frame description yet)")}
                    </p>

                    {kfs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] text-zinc-500">
                          {t("版本：", "Take: ")}
                        </span>
                        {kfs.map((kf, idx) => {
                          const isCurrent = activeKf?.keyframeId === kf.keyframeId;
                          return (
                            <button
                              key={kf.keyframeId}
                              type="button"
                              disabled={selectingKeyId === kf.keyframeId}
                              onClick={() => void handleSelectVersion(shot.shotId, kf.keyframeId)}
                              className={`chamfer-sm border px-1.5 py-0.5 font-mono-tech text-[10px] font-bold transition-colors ${
                                isCurrent
                                  ? "border-gold bg-gold text-obsidian"
                                  : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                              }`}
                            >
                              v{idx + 1}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* 單鏡微調提示詞並單獨重繪抽屜 */}
                    {isPromptOpen && (
                      <div className="space-y-1.5 border border-gold-border/70 bg-obsidian p-2">
                        <div className="flex items-center justify-between text-[10px] text-gold">
                          <span>
                            {t(
                              "自訂本鏡首幀提示詞（留空則自動編譯）",
                              "Custom keyframe prompt (leave blank to auto-compile)"
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingPromptShotId(null)}
                            className="text-zinc-400 hover:text-ink"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={customPromptVal}
                          onChange={(e) =>
                            setCustomPrompts((prev) => ({
                              ...prev,
                              [shot.shotId]: e.target.value,
                            }))
                          }
                          placeholder={
                            activeKf?.prompt ||
                            t(
                              `可覆寫 ${shot.shotNumber} 畫面構圖、景別、動作細節或光影方向...`,
                              `Override framing, shot size, action, or lighting for ${shot.shotNumber}...`
                            )
                          }
                          className="w-full border border-stroke bg-panel p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={quoting || generating}
                          onClick={() => void handleRequestQuote([shot.shotId])}
                          className="chamfer-sm flex w-full items-center justify-center gap-1 bg-gold py-1.5 text-[11px] font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t(
                            `試算並單獨重繪 ${shot.shotNumber}`,
                            `Quote & Re-render ${shot.shotNumber}`
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 卡片底部快捷鈕 */}
                <div className="flex items-center justify-between gap-1.5 border-t border-stroke bg-obsidian/60 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setEditingPromptShotId(isPromptOpen ? null : shot.shotId)
                    }
                    className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-gold"
                  >
                    <Edit3 className="h-3 w-3" />
                    {isPromptOpen
                      ? t("收合微調", "Hide Editor")
                      : t("微調詞／重繪", "Edit / Re-render")}
                  </button>
                  <button
                    type="button"
                    disabled={quoting || generating}
                    onClick={() => void handleRequestQuote([shot.shotId])}
                    className="chamfer-sm border border-gold-border/70 bg-gold/10 px-2 py-0.5 text-[10px] font-semibold text-gold hover:bg-gold hover:text-obsidian disabled:opacity-40 transition-colors"
                  >
                    {t("單鏡試算", "Quote Shot")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
