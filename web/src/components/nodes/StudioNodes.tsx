import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { CanvasNode, Preset } from "@studio/shared";
import {
  Image as ImageIcon,
  FileText,
  Sparkles,
  Film,
  Layers,
  Copy,
  Check,
  Loader2,
  Tag,
  DollarSign,
  Video,
} from "lucide-react";
import { formatFocalLengthHint, formatSourceTagLabel, pickUiText, useI18n } from "../../i18n";
import { useStudioStore } from "../../store";
import {
  formatFriendlyModelName,
  getPresetDisplayName,
} from "../../utils/modelDisplay";
import {
  buildRenoiseMaterialThumbUrl,
  sanitizeSafeMediaUrl,
} from "../../utils/safeMediaUrl";
import { CameraMotionPreview } from "../CameraMotionPreview";

function displaySourceTag(tag: string | undefined, isEn: boolean): string {
  return formatSourceTagLabel(tag || "手動微調", isEn);
}

function estimateCardCost(
  preset: Preset | undefined,
  params: Record<string, unknown> | undefined,
  isEn = false
): string | null {
  const pricing = preset?.pricing;
  if (!pricing) return null;
  if (pricing.unit === "per_image" && typeof pricing.estimatedUsd === "number") {
    return `~$${pricing.estimatedUsd.toFixed(2)}`;
  }
  if (pricing.unit === "credits_per_image" && typeof pricing.estimatedUsd === "number") {
    return `~${Math.round(pricing.estimatedUsd)}${isEn ? " pts" : "積分"}`;
  }
  if (pricing.unit === "credits" && typeof pricing.estimatedUsd === "number") {
    return `~${Math.round(pricing.estimatedUsd)}${isEn ? " pts" : "積分"}`;
  }
  if (pricing.unit === "per_second" && pricing.usdPerSecByResolution) {
    const res = String(params?.resolution || "480p");
    const rate = pricing.usdPerSecByResolution[res];
    const durMatch = String(params?.duration || "5s").match(/(\d+(?:\.\d+)?)/);
    const secs = durMatch ? Number.parseFloat(durMatch[1]) : 5;
    if (typeof rate === "number") {
      return `~$${(rate * secs).toFixed(2)}`;
    }
  }
  if (pricing.unit === "credits_per_second" && pricing.usdPerSecByResolution) {
    const res = String(params?.resolution || "480p");
    const rate = pricing.usdPerSecByResolution[res];
    const durMatch = String(params?.duration || "10s").match(/(\d+(?:\.\d+)?)/);
    const secs = durMatch ? Number.parseFloat(durMatch[1]) : 10;
    if (typeof rate === "number") {
      return `~${Math.round(rate * secs)}${isEn ? " pts" : "積分"}`;
    }
  }
  return null;
}

function useCopyText() {
  const [copied, setCopied] = React.useState(false);
  const copy = (text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

function resolveAssetPreviewUrl(
  httpUrl: string | undefined,
  mediaType: string | undefined,
  matId: string | undefined,
  projectId: string | null
): string | undefined {
  const safeHttp = sanitizeSafeMediaUrl(httpUrl, projectId);
  if (safeHttp) return safeHttp;
  if (mediaType === "image") {
    return buildRenoiseMaterialThumbUrl(matId);
  }
  return undefined;
}

/**
 * 01·AST 參考素材節點（白／石墨裝甲切角卡，外層保留定位以避免 clip-path 裁切 Handle）
 */
export function AssetNode({ data, selected }: NodeProps) {
  const { t } = useI18n();
  const currentProjectId = useStudioStore((s) => s.currentProjectId);
  const d = data as unknown as Extract<CanvasNode, { type: "asset" }>["data"];
  const matId = d.externalRefs?.renoiseMaterialId;
  const previewUrl = resolveAssetPreviewUrl(
    d.httpUrl,
    d.mediaType,
    matId,
    currentProjectId
  );
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [previewUrl]);

  return (
    <div className="relative w-64">
      <div
        className={`chamfer-card border bg-panel shadow-2xl transition-all duration-100 ${
          selected ? "border-gold gold-border-glow" : "border-stroke"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5 border-b border-stroke bg-panel-high/90 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink truncate">
            <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-zinc-200 shrink-0">
              01·AST
            </span>
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-zinc-300" />
            <span className="truncate">{d.label || t("參考素材", "Reference Asset")}</span>
          </div>
          {d.assetCode && (
            <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] font-bold text-ink shrink-0">
              {d.assetCode}
            </span>
          )}
        </div>

        <div className="p-2.5 space-y-2">
          {previewUrl && d.mediaType === "image" && !imgFailed ? (
            <img
              src={previewUrl}
              alt={d.label}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="h-28 w-full rounded-sm object-cover bg-obsidian border border-stroke"
            />
          ) : (
            <div className="flex h-20 items-center justify-center rounded-sm border border-dashed border-stroke bg-obsidian text-[11px] text-zinc-400">
              {d.mediaType === "audio"
                ? t("音色素材", "Voice Asset")
                : d.mediaType === "video"
                ? t("參考影片", "Ref Video")
                : t("尚無本機預覽圖", "No Local Preview")}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1 text-[10px] text-zinc-400">
            <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 uppercase text-zinc-300">
              {d.assetRole}
            </span>
            {matId && (
              <span className="font-mono-tech inline-flex items-center gap-0.5 rounded-sm border border-gold-border bg-gold/10 px-1.5 py-0.5 text-gold">
                <Tag className="h-2.5 w-2.5" />@{matId}
              </span>
            )}
          </div>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("素材輸出：連線至生圖／生片節點", "Asset output: connect to Image/Video node")}
        className="!bg-ink"
      />
    </div>
  );
}

/**
 * 02·PRM 提示詞節點（香檳金裝甲切角卡）
 */
export function PromptNode({ id, data, selected }: NodeProps) {
  const { t, isEn } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "prompt" }>["data"];
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const openCameraDeck = useStudioStore((s) => s.openCameraDeck);

  const linkedCamStats = React.useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    let total = 0;
    let pending = 0;
    for (const e of edges) {
      if (e.target !== id) continue;
      const src = nodeMap.get(e.source);
      if (src?.type !== "camera_motion" || seen.has(src.id)) continue;
      seen.add(src.id);
      total++;
      if (src.data.pendingPromptSync) pending++;
    }
    return { total, pending };
  }, [nodes, edges, id]);

  return (
    <div className="relative w-72">
      <div
        className={`chamfer-card border bg-panel shadow-2xl transition-all duration-100 ${
          selected ? "border-gold gold-border-glow" : "border-gold-border/70"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5 border-b border-gold-border/60 bg-gold/10 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-gold truncate">
            <span className="font-mono-tech rounded-sm bg-gold px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-obsidian shrink-0">
              02·PRM
            </span>
            <FileText className="h-3.5 w-3.5 shrink-0 text-gold" />
            <span className="truncate text-ink">{d.label || t("提示詞", "Prompt")}</span>
          </div>
          <span className="chamfer-sm border border-gold-border bg-obsidian px-1.5 py-0.5 text-[10px] text-gold-light shrink-0">
            {displaySourceTag(d.sourceTag, isEn)}
          </span>
        </div>

        <div className="p-2.5 pl-6">
          <div className="max-h-28 overflow-hidden whitespace-pre-wrap break-words rounded-sm bg-obsidian p-2 text-[11px] leading-relaxed text-zinc-200 border border-stroke">
            {d.content || t("點擊右側檢視器輸入原樣提示詞（系統絕不自動篡改）", "Click to edit verbatim prompt in Inspector (never auto-rewritten)")}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono-tech text-[10px] text-zinc-400">
            <span>{d.content.length} {t("字", "chars")}</span>
            <span>{t("歷史版次：", "Rev: ")}{d.history?.length ?? 0}</span>
          </div>

          {linkedCamStats.total > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openCameraDeck({ promptId: id, pendingOnly: false });
              }}
              title={t(
                "打開此提示詞的運鏡折疊卡表查看或修改運鏡",
                "Open collapsible Camera Card Table for this prompt"
              )}
              className={`mt-2 flex w-full items-center justify-between gap-1.5 chamfer-sm border px-2 py-1 text-[10px] font-semibold transition-colors ${
                linkedCamStats.pending > 0
                  ? "border-amber-400/80 bg-amber-500/15 text-amber-200 hover:bg-amber-400 hover:text-obsidian"
                  : "border-gold-border/70 bg-obsidian text-gold-light hover:bg-gold hover:text-obsidian"
              }`}
            >
              <span className="inline-flex items-center gap-1 truncate">
                <Video className="h-3 w-3 shrink-0" />
                <span>
                  {t(
                    `運鏡卡表（${linkedCamStats.total} 鏡）`,
                    `Cam Table (${linkedCamStats.total})`
                  )}
                </span>
              </span>
              <span className="inline-flex items-center gap-1 shrink-0 font-mono-tech text-[9.5px]">
                {linkedCamStats.pending > 0 && (
                  <span className="rounded-sm bg-amber-400/20 px-1 py-0.5 text-amber-200">
                    {t(`待修 ${linkedCamStats.pending}`, `Pending ${linkedCamStats.pending}`)}
                  </span>
                )}
                <span>▸</span>
              </span>
            </button>
          )}
        </div>
      </div>

      <Handle
        type="target"
        position={Position.Left}
        id="camera_ref"
        style={{ top: "50%" }}
        title={t("僅供 06·CAM 運鏡卡連入（視覺參考對照，不重複拼接進生片詞）", "06·CAM camera cards only (visual guide only, never duplicated into prompt)")}
        className="!bg-gold"
      />
      <span
        title={t("運鏡基準卡插槽", "Camera reference slot")}
        className="pointer-events-none absolute left-2.5 top-[45%] font-mono-tech text-[9px] text-gold-light"
      >
        {t("鏡", "C")}
      </span>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("提示詞輸出：連線至生圖／生片節點「詞」插槽", "Prompt output: connect to Prompt input")}
        className="!bg-gold"
      />
    </div>
  );
}

/**
 * 06·CAM 分鏡運鏡基準卡節點（純視覺參考，內嵌 60fps 動態示意圖，絕不重複拼接進生片提示詞）
 */
export function CameraMotionNode({ id, data, selected }: NodeProps) {
  const { t, isEn } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "camera_motion" }>["data"];
  const styleLibrary = useStudioStore((s) => s.styleLibrary);
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);

  const preset = styleLibrary?.cameraStyles.find((c) => c.id === d.cameraStyleId);
  const displayName = pickUiText(
    isEn,
    preset?.name || d.label || d.cameraStyleId,
    preset?.enName
  );
  const feeling = isEn
    ? d.feelingEffect && d.feelingEffect !== preset?.feelingEffect
      ? d.feelingEffect
      : preset?.feelingEffectEn || d.feelingEffect || preset?.feelingEffect
    : d.feelingEffect || preset?.feelingEffect;
  const moveSummary = isEn
    ? d.cameraMoveSummary && d.cameraMoveSummary !== preset?.physicalMovePrompt
      ? d.cameraMoveSummary
      : preset?.enMovePrompt || d.cameraMoveSummary || preset?.physicalMovePrompt
    : d.cameraMoveSummary || preset?.physicalMovePrompt;
  const shotSizeText = isEn
    ? d.shotSize && d.shotSize !== preset?.shotSizeHint
      ? d.shotSize
      : preset?.shotSizeHintEn || d.shotSize
    : d.shotSize;
  const focal = formatFocalLengthHint(
    d.focalLengthHint || preset?.focalLengthHint,
    isEn
  );

  // 檢查所有連入的提示詞節點下是否有多張分鏡卡使用同一款運鏡
  const hasSameStylePeer = React.useMemo(() => {
    const outTargets = new Set(
      edges
        .filter((e) => {
          if (e.source !== id) return false;
          const targetNode = nodes.find((n) => n.id === e.target);
          return e.targetHandle === "camera_ref" || targetNode?.type === "prompt";
        })
        .map((e) => e.target)
    );
    if (outTargets.size === 0) return false;
    return edges.some((e) => {
      if (e.source === id || !outTargets.has(e.target)) return false;
      const peer = nodes.find((n) => n.id === e.source);
      return peer?.type === "camera_motion" && peer.data.cameraStyleId === d.cameraStyleId;
    });
  }, [edges, nodes, id, d.cameraStyleId]);

  const usedByChips =
    d.usedByShots && d.usedByShots.length > 0
      ? d.usedByShots
      : d.shotNumber
      ? [d.timeRangeLabel ? `${d.shotNumber} (${d.timeRangeLabel})` : d.shotNumber]
      : [];

  const isPending = Boolean(d.pendingPromptSync);
  const fromId = d.changeRequest?.fromCameraStyleId || d.appliedCameraStyleId;
  const fromPreset = fromId
    ? styleLibrary?.cameraStyles.find((c) => c.id === fromId)
    : undefined;
  const fromName =
    fromId && fromId !== d.cameraStyleId
      ? pickUiText(isEn, fromPreset?.name || fromId, fromPreset?.enName)
      : undefined;

  return (
    <div className="relative w-64">
      <div
        className={`chamfer-card border bg-panel shadow-2xl transition-all duration-100 ${
          isPending
            ? "border-amber-400 ring-1 ring-amber-400/50"
            : selected
            ? "border-gold gold-border-glow"
            : "border-gold-border/80"
        }`}
      >
        <div
          className={`flex items-center justify-between gap-1.5 border-b px-2.5 py-1.5 ${
            isPending
              ? "border-amber-400/60 bg-amber-500/15"
              : "border-gold-border/60 bg-gold/10"
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink truncate">
            <span className="font-mono-tech rounded-sm bg-obsidian border border-gold-border px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-gold shrink-0">
              06·CAM
            </span>
            <Video className="h-3 w-3 shrink-0 text-gold" />
            <span className="truncate font-mono-tech text-gold-light">
              {d.shotNumber || t("分鏡", "SHOT")}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isPending && (
              <span
                title={t("已標注待修改提示詞（通知 Agent）", "Marked pending prompt update for Agent")}
                className="font-mono-tech rounded-sm border border-amber-400/80 bg-amber-500/25 px-1 py-0.5 text-[8px] font-bold text-amber-200"
              >
                {t("待改詞", "PENDING")}
              </span>
            )}
            {d.timeRangeLabel && (
              <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[9px] text-zinc-200">
                {d.timeRangeLabel}
              </span>
            )}
            {d.autoMatched && !isPending && (
              <span
                title={t("由關鍵字自動對應（點開可手動調整）", "Auto-inferred from text (click to adjust)")}
                className="font-mono-tech rounded-sm border border-gold-border/50 bg-obsidian px-1 py-0.5 text-[8px] text-zinc-400"
              >
                {t("自動", "AUTO")}
              </span>
            )}
          </div>
        </div>

        <div className="p-2 space-y-1.5">
          <CameraMotionPreview motionType={d.cameraStyleId} active={selected} compact />

          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-bold text-ink truncate" title={displayName}>
              {displayName}
            </span>
            {focal && (
              <span className="shrink-0 font-mono-tech text-[9px] text-gold">
                {focal}
              </span>
            )}
          </div>

          {(usedByChips.length > 0 || hasSameStylePeer) && (
            <div className="flex flex-wrap items-center gap-1">
              {usedByChips.slice(0, 3).map((chip) => (
                <span
                  key={chip}
                  className="font-mono-tech rounded-sm border border-gold-border/60 bg-obsidian px-1 py-0.5 text-[8px] text-gold-light"
                >
                  {chip}
                </span>
              ))}
              {usedByChips.length > 3 && (
                <span className="font-mono-tech text-[8px] text-zinc-400">
                  +{usedByChips.length - 3}
                </span>
              )}
              {hasSameStylePeer && (
                <span
                  title={t("同段有其他分鏡也使用相同運鏡款", "Another shot in this clip uses the same camera style")}
                  className="rounded-sm border border-stroke bg-panel-high px-1 py-0.5 text-[8px] text-zinc-300"
                >
                  {t("同款運鏡", "Shared")}
                </span>
              )}
            </div>
          )}

          {isPending && (
            <div className="rounded-sm border border-amber-400/50 bg-amber-500/10 px-1.5 py-1 text-[9px] leading-snug text-amber-200">
              <div className="font-semibold truncate">
                {fromName
                  ? t(`改為：${displayName}（原：${fromName}）`, `→ ${displayName} (was ${fromName})`)
                  : t(`待依「${displayName}」改寫提示詞`, `Pending sync to "${displayName}"`)}
              </div>
              {d.changeRequest?.note && (
                <div className="truncate text-amber-100/80">
                  {d.changeRequest.note}
                </div>
              )}
            </div>
          )}

          {feeling && (
            <div className="text-[10px] font-semibold text-gold-light truncate">
              {t("體感：", "Feel: ")}
              {feeling}
            </div>
          )}

          {(shotSizeText || moveSummary) && (
            <div className="line-clamp-2 text-[10px] leading-snug text-zinc-400">
              {shotSizeText ? `[${shotSizeText}] ` : ""}
              {moveSummary}
            </div>
          )}
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("運鏡參考輸出：連至 02·PRM 提示詞卡的「鏡」插槽", "Camera guide output: connect to 02·PRM Cam slot")}
        className="!bg-gold"
      />
    </div>
  );
}

/**
 * 03·IMG 生圖節點（銀白／石墨裝甲切角卡）
 */
export function ImageGenNode({ id, data, selected }: NodeProps) {
  const { t, isEn } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "image_gen" }>["data"];
  const preset = useStudioStore((s) => s.presets.find((p) => p.id === d.presetId));
  const estCost = estimateCardCost(preset, d.params, isEn);
  const activeJob = useStudioStore((s) =>
    s.activeJobs.find((j) => j.nodeId === id)
  );
  const pendingJob = useStudioStore((s) =>
    s.pendingApprovals.find((j) => j.nodeId === id)
  );

  return (
    <div className="relative w-64">
      <div
        className={`chamfer-card border bg-panel shadow-2xl transition-all duration-100 ${
          selected ? "border-gold gold-border-glow" : "border-stroke"
        }`}
      >
        <div className="flex items-center justify-between border-b border-stroke bg-panel-high/90 px-3 py-2 gap-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink truncate">
            <span className="font-mono-tech rounded-sm border border-zinc-400/50 bg-obsidian px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-ink shrink-0">
              03·IMG
            </span>
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-zinc-200" />
            <span className="truncate">{d.label || t("生圖節點", "Image Gen Node")}</span>
          </div>
          {estCost ? (
            <span className="font-mono-tech inline-flex items-center rounded-sm border border-gold-border bg-gold/15 px-1.5 py-0.5 text-[10px] font-bold text-gold shrink-0">
              {estCost.startsWith("~$") ? (
                <>
                  <DollarSign className="h-2.5 w-2.5" />
                  {estCost.replace("~$", "~")}
                </>
              ) : (
                estCost
              )}
            </span>
          ) : (
            <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] uppercase text-zinc-200 shrink-0">
              {d.provider}
            </span>
          )}
        </div>

        <div className="p-3 pl-6 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-1">
            <div
              className="text-[11px] font-medium text-zinc-200 truncate"
              title={`${getPresetDisplayName(preset, isEn) || d.presetId} (${preset?.modelId || d.presetId})`}
            >
              {formatFriendlyModelName(preset, d.presetId, isEn)}
            </div>
            <span
              className={`font-mono-tech rounded-sm px-1.5 py-0.5 text-[9px] uppercase shrink-0 border ${
                d.provider === "renoise"
                  ? "border-stroke bg-panel-high text-ink"
                  : "border-gold-border/70 bg-gold/10 text-gold"
              }`}
            >
              {d.provider}
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-mono-tech text-[10px] text-zinc-300">
            <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5">
              {d.mode}
            </span>
            <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5">
              {String(d.params?.aspect_ratio || "21:9")}
            </span>
          </div>

          {activeJob && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between font-mono-tech text-[10px] text-gold">
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {activeJob.status}
                </span>
                <span>{activeJob.progressPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-obsidian border border-stroke">
                <div
                  className="h-full bg-gold transition-all duration-100"
                  style={{ width: `${activeJob.progressPct}%` }}
                />
              </div>
            </div>
          )}

          {pendingJob && (
            <div className="rounded-sm border border-gold-border bg-gold/15 px-2 py-1 text-[10px] text-ink">
              {t("待核准扣費（", "Awaiting Approval (")}
              <span className="font-mono-tech text-gold">
                {typeof pendingJob.estimatedCredits === "number"
                  ? t(
                      `預估 ${pendingJob.estimatedCredits} 積分`,
                      `Est. ${pendingJob.estimatedCredits} pts`
                    )
                  : t(
                      `預估 $${pendingJob.estimatedUsd.toFixed(3)}`,
                      `Est. $${pendingJob.estimatedUsd.toFixed(3)}`
                    )}
              </span>
              {t("）", ")")}
            </div>
          )}
        </div>
      </div>

      {/* 左側輸入插槽（附懸停功能提示） */}
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: "38%" }}
        title={t("提示詞輸入（連接 02·PRM 節點）", "Prompt input (connect from 02·PRM)")}
        className="!bg-gold"
      />
      <span
        title={t("提示詞輸入", "Prompt input")}
        className="absolute left-2.5 top-[34%] font-mono-tech text-[9px] text-gold-light cursor-help"
      >
        {t("詞", "P")}
      </span>

      <Handle
        type="target"
        position={Position.Left}
        id="ref_images"
        style={{ top: "70%" }}
        title={t("參考圖輸入（連接 01·AST 或上游圖片節點）", "Reference image input (connect from 01·AST or upstream image)")}
        className="!bg-ink"
      />
      <span
        title={t("參考圖輸入", "Reference image input")}
        className="absolute left-2.5 top-[66%] font-mono-tech text-[9px] text-zinc-400 cursor-help"
      >
        {t("圖", "Img")}
      </span>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("生成結果輸出（連接 05·RES 版本櫃或下游生片節點）", "Generated output (connect to 05·RES or Video node)")}
        className="!bg-ink"
      />
    </div>
  );
}

/**
 * 04·VID 影片生成節點（香檳金主力強調裝甲切角卡）
 */
export function VideoGenNode({ id, data, selected }: NodeProps) {
  const { t, isEn } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "video_gen" }>["data"];
  const preset = useStudioStore((s) => s.presets.find((p) => p.id === d.presetId));
  const estCost = estimateCardCost(preset, d.params, isEn);
  const activeJob = useStudioStore((s) =>
    s.activeJobs.find((j) => j.nodeId === id)
  );
  const pendingJob = useStudioStore((s) =>
    s.pendingApprovals.find((j) => j.nodeId === id)
  );

  const sockets: Array<{ id: string; label: string; tip: string; top: string; color: string }> = [
    { id: "prompt", label: t("詞", "P"), tip: t("提示詞輸入（連接 02·PRM）", "Prompt input (from 02·PRM)"), top: "24%", color: "!bg-gold" },
    { id: "first_frame", label: t("首", "1st"), tip: t("首幀參考圖（固定開場畫面）", "First frame reference image"), top: "40%", color: "!bg-ink" },
    { id: "end_frame", label: t("尾", "End"), tip: t("尾幀參考圖（固定結尾畫面）", "End frame reference image"), top: "54%", color: "!bg-zinc-400" },
    { id: "ref_images", label: t("圖", "Img"), tip: t("角色／場景／道具參考圖", "Character / scene / prop reference images"), top: "68%", color: "!bg-ink" },
    { id: "ref_videos", label: t("影", "Vid"), tip: t("動作／運鏡參考影片", "Reference motion video"), top: "82%", color: "!bg-gold-deep" },
    { id: "ref_audios", label: t("音", "Aud"), tip: t("角色音色或參考音訊 WAV", "Character voice / reference audio"), top: "93%", color: "!bg-zinc-300" },
  ];

  return (
    <div className="relative w-72 min-h-[172px]">
      <div
        className={`chamfer-card min-h-[172px] border bg-panel shadow-2xl transition-all duration-100 ${
          selected ? "border-gold gold-border-glow" : "border-gold-border"
        }`}
      >
        <div className="flex items-center justify-between border-b border-gold-border/70 bg-gold/15 px-3 py-2 gap-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink truncate">
            <span className="font-mono-tech rounded-sm bg-gold px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-obsidian shrink-0">
              04·VID
            </span>
            <Film className="h-3.5 w-3.5 shrink-0 text-gold" />
            <span className="truncate">{d.label || t("影片生成", "Video Gen")}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {estCost && (
              <span className="font-mono-tech rounded-sm border border-gold-border bg-obsidian px-1.5 py-0.5 text-[10px] font-bold text-gold">
                {estCost}
              </span>
            )}
            <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] text-zinc-200">
              {String(d.params?.resolution || "480p")}
            </span>
          </div>
        </div>

        <div className="p-3 pl-7 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-1">
            <div
              className="text-[11px] font-medium text-zinc-200 truncate"
              title={`${getPresetDisplayName(preset, isEn) || d.presetId} (${preset?.modelId || d.presetId})`}
            >
              {formatFriendlyModelName(preset, d.presetId, isEn)}
            </div>
            <span
              className={`font-mono-tech rounded-sm px-1.5 py-0.5 text-[9px] uppercase shrink-0 border ${
                d.provider === "renoise"
                  ? "border-stroke bg-panel-high text-ink"
                  : "border-gold-border/70 bg-gold/10 text-gold"
              }`}
            >
              {d.provider}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1 font-mono-tech text-[10px] text-zinc-300">
            <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5">
              {t("時長", "Dur")} {String(d.params?.duration || "10s")}
            </span>
            <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5">
              {t("比例", "Ratio")} {String(d.params?.aspect_ratio || "21:9")}
            </span>
            <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5">
              {d.params?.audio === false ? t("無聲", "Muted") : t("原生音訊", "Audio")}
            </span>
          </div>

          {activeJob && (
            <div className="space-y-1 pt-1">
              <div className="flex items-center justify-between font-mono-tech text-[10px] text-gold">
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {activeJob.status}
                </span>
                <span>{activeJob.progressPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-sm bg-obsidian border border-stroke">
                <div
                  className="h-full bg-gold transition-all duration-100"
                  style={{ width: `${activeJob.progressPct}%` }}
                />
              </div>
            </div>
          )}

          {pendingJob && (
            <div className="rounded-sm border border-gold-border bg-gold/15 px-2 py-1 text-[10px] text-ink">
              {t("待核准扣費（", "Awaiting Approval (")}
              <span className="font-mono-tech text-gold">
                {typeof pendingJob.estimatedCredits === "number"
                  ? t(
                      `預估 ${pendingJob.estimatedCredits} 積分`,
                      `Est. ${pendingJob.estimatedCredits} pts`
                    )
                  : t(
                      `預估 $${pendingJob.estimatedUsd.toFixed(3)}`,
                      `Est. $${pendingJob.estimatedUsd.toFixed(3)}`
                    )}
              </span>
              {t("）", ")")}
            </div>
          )}
        </div>
      </div>

      {sockets.map((s) => (
        <React.Fragment key={s.id}>
          <Handle
            type="target"
            position={Position.Left}
            id={s.id}
            style={{ top: s.top }}
            title={s.tip}
            className={s.color}
          />
          <span
            style={{ top: `calc(${s.top} - 6px)` }}
            title={s.tip}
            className="absolute left-2.5 font-mono-tech text-[9px] text-zinc-400 cursor-help"
          >
            {s.label}
          </span>
        </React.Fragment>
      ))}

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("成片輸出（連接 05·RES 版本櫃）", "Rendered video output (connect to 05·RES)")}
        className="!bg-gold"
      />
    </div>
  );
}

/**
 * 05·RES 版本櫃輸出終點節點（黑白灰 × 拉絲暗金成片收尾卡）
 */
export function ResultNode({ data, selected }: NodeProps) {
  const { t } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "result" }>["data"];
  const { copied, copy } = useCopyText();
  const activeTake =
    d.takes.find((t) => t.takeId === d.selectedTakeId) ??
    d.takes[d.takes.length - 1];

  return (
    <div className="relative w-72">
      <div
        className={`chamfer-card border bg-panel shadow-2xl transition-all duration-100 ${
          selected ? "border-gold gold-border-glow" : "border-gold-border"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5 border-b border-gold-border/60 bg-panel-high/95 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink truncate">
            <span className="h-2 w-2 rounded-full bg-gold shrink-0" />
            <span className="font-mono-tech rounded-sm bg-ink px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-obsidian shrink-0">
              05·RES
            </span>
            <Layers className="h-3.5 w-3.5 shrink-0 text-gold" />
            <span className="truncate">{d.label || t("結果與版本", "Result & Takes")}</span>
          </div>
          <span className="font-mono-tech rounded-sm border border-gold-border bg-obsidian px-1.5 py-0.5 text-[10px] font-bold text-gold shrink-0">
            {d.takes.length} takes
          </span>
        </div>

        <div className="p-2.5 space-y-2">
          {activeTake ? (
            <>
              <div className="aspect-[21/9] w-full overflow-hidden rounded-sm bg-obsidian border border-stroke flex items-center justify-center">
                {activeTake.mediaType === "video" ? (
                  <video
                    src={activeTake.httpUrl}
                    poster={activeTake.thumbUrl}
                    preload="metadata"
                    controls
                    playsInline
                    muted
                    className="h-full w-full bg-black object-contain"
                  />
                ) : (
                  <img
                    src={activeTake.httpUrl}
                    alt={activeTake.takeId}
                    className="h-full w-full bg-black object-cover"
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-[10px]">
                <span className="font-mono-tech font-bold text-gold">
                  {activeTake.takeId}
                </span>
                <button
                  onClick={(e) => copy(activeTake.filePath, e)}
                  className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-obsidian px-2 py-0.5 text-zinc-200 hover:border-gold-border hover:text-gold transition-colors duration-100"
                  title={activeTake.filePath}
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-gold" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copied ? t("已複製路徑", "Path Copied") : t("複製絕對路徑", "Copy Path")}
                </button>
              </div>
            </>
          ) : (
            <div className="flex aspect-[21/9] w-full items-center justify-center rounded-sm border border-dashed border-stroke bg-obsidian px-3 text-center text-[11px] text-zinc-500">
              {t("尚無成品版本（連接上游生成節點並執行）", "No takes yet (connect an upstream generator node and run)")}
            </div>
          )}
        </div>
      </div>

      <Handle
        type="target"
        position={Position.Left}
        id="takes_in"
        title={t("接收上游生圖／生片成品版本", "Receives rendered takes from upstream generator")}
        className="!bg-gold"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        title={t("將選中版本傳遞給下游節點作為參考素材", "Pass selected take downstream as reference")}
        className="!bg-gold-light"
      />
    </div>
  );
}

export const studioNodeTypes = {
  asset: AssetNode,
  prompt: PromptNode,
  camera_motion: CameraMotionNode,
  image_gen: ImageGenNode,
  video_gen: VideoGenNode,
  result: ResultNode,
};
