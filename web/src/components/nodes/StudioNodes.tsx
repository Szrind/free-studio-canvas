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
} from "lucide-react";
import { useI18n } from "../../i18n";
import { useStudioStore } from "../../store";

function estimateCardCost(
  preset: Preset | undefined,
  params: Record<string, unknown> | undefined
): string | null {
  const pricing = preset?.pricing;
  if (!pricing) return null;
  if (pricing.unit === "per_image" && typeof pricing.estimatedUsd === "number") {
    return `~$${pricing.estimatedUsd.toFixed(2)}`;
  }
  if (pricing.unit === "credits_per_image" && typeof pricing.estimatedUsd === "number") {
    return `~${Math.round(pricing.estimatedUsd)}積分`;
  }
  if (pricing.unit === "credits" && typeof pricing.estimatedUsd === "number") {
    return `~${Math.round(pricing.estimatedUsd)}積分`;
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
      return `~${Math.round(rate * secs)}積分`;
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

/**
 * 01·AST 參考素材節點（白／石墨裝甲切角卡，外層保留定位以避免 clip-path 裁切 Handle）
 */
export function AssetNode({ data, selected }: NodeProps) {
  const { t } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "asset" }>["data"];
  const matId = d.externalRefs?.renoiseMaterialId;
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
          {d.httpUrl && d.mediaType === "image" ? (
            <img
              src={d.httpUrl}
              alt={d.label}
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
        className="!bg-ink"
      />
    </div>
  );
}

/**
 * 02·PRM 提示詞節點（香檳金裝甲切角卡）
 */
export function PromptNode({ data, selected }: NodeProps) {
  const { t } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "prompt" }>["data"];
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
            <span className="truncate text-ink">{d.label || "提示詞"}</span>
          </div>
          <span className="chamfer-sm border border-gold-border bg-obsidian px-1.5 py-0.5 text-[10px] text-gold-light shrink-0">
            {d.sourceTag || "手動微調"}
          </span>
        </div>

        <div className="p-2.5">
          <div className="max-h-28 overflow-hidden whitespace-pre-wrap break-words rounded-sm bg-obsidian p-2 text-[11px] leading-relaxed text-zinc-200 border border-stroke">
            {d.content || t("點擊右側檢視器輸入原樣提示詞（系統絕不自動篡改）", "Click to edit verbatim prompt in Inspector (never auto-rewritten)")}
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono-tech text-[10px] text-zinc-400">
            <span>{d.content.length} {t("字", "chars")}</span>
            <span>{t("歷史版次：", "Rev: ")}{d.history?.length ?? 0}</span>
          </div>
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        className="!bg-gold"
      />
    </div>
  );
}

/**
 * 03·IMG 生圖節點（銀白／石墨裝甲切角卡）
 */
export function ImageGenNode({ id, data, selected }: NodeProps) {
  const { t } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "image_gen" }>["data"];
  const preset = useStudioStore((s) => s.presets.find((p) => p.id === d.presetId));
  const estCost = estimateCardCost(preset, d.params);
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
            <span className="truncate">{d.label || "生圖節點"}</span>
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
              className="font-mono-tech text-[10px] text-zinc-200 truncate"
              title={preset?.displayName || d.presetId}
            >
              {preset?.modelId || d.presetId}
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
              待核准扣費（
              <span className="font-mono-tech text-gold">
                {typeof pendingJob.estimatedCredits === "number"
                  ? `預估 ${pendingJob.estimatedCredits} 積分`
                  : `預估 $${pendingJob.estimatedUsd.toFixed(3)}`}
              </span>
              ）
            </div>
          )}
        </div>
      </div>

      {/* 左側輸入插槽 */}
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: "38%" }}
        className="!bg-gold"
      />
      <span className="pointer-events-none absolute left-2.5 top-[34%] font-mono-tech text-[9px] text-gold-light">
        {t("詞", "P")}
      </span>

      <Handle
        type="target"
        position={Position.Left}
        id="ref_images"
        style={{ top: "70%" }}
        className="!bg-ink"
      />
      <span className="pointer-events-none absolute left-2.5 top-[66%] font-mono-tech text-[9px] text-zinc-400">
        {t("圖", "I")}
      </span>

      <Handle
        type="source"
        position={Position.Right}
        id="out"
        className="!bg-ink"
      />
    </div>
  );
}

/**
 * 04·VID 影片生成節點（香檳金主力強調裝甲切角卡）
 */
export function VideoGenNode({ id, data, selected }: NodeProps) {
  const { t } = useI18n();
  const d = data as unknown as Extract<CanvasNode, { type: "video_gen" }>["data"];
  const preset = useStudioStore((s) => s.presets.find((p) => p.id === d.presetId));
  const estCost = estimateCardCost(preset, d.params);
  const activeJob = useStudioStore((s) =>
    s.activeJobs.find((j) => j.nodeId === id)
  );
  const pendingJob = useStudioStore((s) =>
    s.pendingApprovals.find((j) => j.nodeId === id)
  );

  const sockets: Array<{ id: string; label: string; top: string; color: string }> = [
    { id: "prompt", label: t("詞", "P"), top: "24%", color: "!bg-gold" },
    { id: "first_frame", label: t("首", "1st"), top: "40%", color: "!bg-ink" },
    { id: "end_frame", label: t("尾", "End"), top: "54%", color: "!bg-zinc-400" },
    { id: "ref_images", label: t("圖", "Img"), top: "68%", color: "!bg-ink" },
    { id: "ref_videos", label: t("影", "Vid"), top: "82%", color: "!bg-gold-deep" },
    { id: "ref_audios", label: t("音", "Aud"), top: "93%", color: "!bg-zinc-300" },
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
            <span className="truncate">{d.label || "影片生成"}</span>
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
              className="font-mono-tech text-[10px] text-zinc-200 truncate"
              title={preset?.displayName || d.presetId}
            >
              {preset?.modelId || d.presetId}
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
              待核准扣費（
              <span className="font-mono-tech text-gold">
                {typeof pendingJob.estimatedCredits === "number"
                  ? `預估 ${pendingJob.estimatedCredits} 積分`
                  : `預估 $${pendingJob.estimatedUsd.toFixed(3)}`}
              </span>
              ）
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
            className={s.color}
          />
          <span
            style={{ top: `calc(${s.top} - 6px)` }}
            className="pointer-events-none absolute left-2.5 font-mono-tech text-[9px] text-zinc-400"
          >
            {s.label}
          </span>
        </React.Fragment>
      ))}

      <Handle
        type="source"
        position={Position.Right}
        id="out"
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
            <span className="truncate">{d.label || "結果與版本"}</span>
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
        className="!bg-gold"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        className="!bg-gold-light"
      />
    </div>
  );
}

export const studioNodeTypes = {
  asset: AssetNode,
  prompt: PromptNode,
  image_gen: ImageGenNode,
  video_gen: VideoGenNode,
  result: ResultNode,
};
