import React from "react";
import {
  AlertTriangle,
  CloudRain,
  FileText,
  Film,
  ImageOff,
  Moon,
  Sparkles,
  Sun,
  Sunrise,
  ZoomIn,
} from "lucide-react";
import type {
  ContinuityShotBrief,
  ContinuityTimeOfDay,
  JobContinuityContext,
} from "@studio/shared";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";

interface ApprovalContinuityStripProps {
  continuity?: JobContinuityContext;
  fallbackPrompt?: string;
}

function renderTimeOfDayBadge(
  timeOfDay: ContinuityTimeOfDay | undefined,
  t: (zh: string, en: string) => string
): React.ReactNode {
  if (!timeOfDay || timeOfDay === "unknown") return null;
  if (timeOfDay === "day") {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-sm border border-gold-border/60 bg-gold/15 px-1 py-0.5 text-[9px] font-semibold text-gold-light whitespace-nowrap">
        <Sun className="h-2.5 w-2.5 shrink-0" />
        {t("日景", "Day")}
      </span>
    );
  }
  if (timeOfDay === "night") {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-sm border border-stroke bg-panel-high px-1 py-0.5 text-[9px] font-semibold text-ink whitespace-nowrap">
        <Moon className="h-2.5 w-2.5 shrink-0 text-gold-light" />
        {t("夜景", "Night")}
      </span>
    );
  }
  if (timeOfDay === "golden_hour") {
    return (
      <span className="inline-flex items-center gap-0.5 rounded-sm border border-gold-border/60 bg-gold/10 px-1 py-0.5 text-[9px] font-semibold text-gold-light whitespace-nowrap">
        <Sunrise className="h-2.5 w-2.5 shrink-0" />
        {t("晨昏", "Golden")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 rounded-sm border border-stroke bg-panel px-1 py-0.5 text-[9px] font-semibold text-zinc-300 whitespace-nowrap">
      <CloudRain className="h-2.5 w-2.5 shrink-0" />
      {t("陰雨", "Overcast")}
    </span>
  );
}

function getStatusPillText(
  status: ContinuityShotBrief["status"],
  t: (zh: string, en: string) => string
): string {
  switch (status) {
    case "rendered":
      return t("已成片", "Done");
    case "keyframe":
      return t("首幀", "Frame");
    case "reference":
      return t("參考", "Ref");
    case "pending":
      return t("待跑", "Pending");
    default:
      return t("分鏡", "Plan");
  }
}

/**
 * 零費用「前後兩鏡連戲預覽條（Prev / Current / Next Continuity Strip）」
 * - 嚴禁掛載 <video>，僅讀取現成靜態縮圖與文字摘要，零 API 扣費、零行動流量偷跑
 * - 點擊任意縮圖可喚起 ContactSheetLightbox 1x–3x 放大檢視光影與服化道細節
 */
export function ApprovalContinuityStrip({
  continuity,
  fallbackPrompt,
}: ApprovalContinuityStripProps) {
  const { t } = useI18n();
  const openLightbox = useIdeaStore((s) => s.openLightbox);
  const [failedThumbs, setFailedThumbs] = React.useState<Record<string, boolean>>({});

  if (!continuity) return null;

  const hasAdjacent = Boolean(continuity.prev || continuity.next);
  if (!hasAdjacent) {
    const cur = continuity.current;
    return (
      <div className="flex items-center justify-between gap-2 border border-stroke bg-obsidian/70 px-2.5 py-1.5 text-[11px] text-zinc-400">
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <Film className="h-3.5 w-3.5 shrink-0 text-gold-light" />
          <span className="truncate">
            {t(
              "連戲預覽：本集僅此單鏡，尚無相鄰前後鏡",
              "Continuity: Standalone shot — no adjacent shots"
            )}
          </span>
        </span>
        {renderTimeOfDayBadge(cur?.timeOfDay, t)}
      </div>
    );
  }

  const slots: Array<{
    role: "prev" | "current" | "next";
    headerLabel: string;
    emptyLabel: string;
    brief: ContinuityShotBrief | null;
  }> = [
    {
      role: "prev",
      headerLabel: t("◀ 上一鏡", "◀ Prev"),
      emptyLabel: t("開篇首鏡", "First shot"),
      brief: continuity.prev,
    },
    {
      role: "current",
      headerLabel: t("● 本鏡", "● Current"),
      emptyLabel: t("待核准", "Pending"),
      brief: continuity.current ?? {
        label: t("本鏡待跑", "Current"),
        promptSummary: fallbackPrompt || "",
        status: "pending",
      },
    },
    {
      role: "next",
      headerLabel: t("下一鏡 ▶", "Next ▶"),
      emptyLabel: t("本段末鏡", "Last shot"),
      brief: continuity.next,
    },
  ];

  return (
    <div className="border border-stroke bg-obsidian/80 p-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-ink">
          <Film className="h-3.5 w-3.5 text-gold-light shrink-0" />
          <span>{t("前後兩鏡連戲預覽", "Prev / Next Continuity")}</span>
          <span className="rounded-sm border border-stroke bg-panel px-1.5 py-0.5 font-mono-tech text-[9px] font-normal text-zinc-400">
            {t("0 費用", "Free")}
          </span>
        </div>

        {continuity.lightingShiftWarning && (
          <span className="inline-flex items-center gap-1 rounded-sm border border-gold-border bg-gold/15 px-1.5 py-0.5 text-[10px] font-bold text-gold-light">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            {t("日夜光影變化", "Day/Night shift")}
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        {slots.map(({ role, headerLabel, emptyLabel, brief }) => {
          const isCurrent = role === "current";
          const slotTag = brief?.shotNumber || brief?.clipId || brief?.label || "";
          const rawSummary = brief?.promptSummary || (isCurrent ? fallbackPrompt || "" : "");
          const summaryText = rawSummary || t("（尚無摘要）", "(No summary)");
          const safeThumbUrl = brief?.thumbUrl?.trim() || "";
          const thumbFailed = Boolean(safeThumbUrl && failedThumbs[safeThumbUrl]);
          const showThumb = Boolean(safeThumbUrl) && !thumbFailed;

          return (
            <div
              key={role}
              className={`flex min-w-0 flex-col overflow-hidden border ${
                isCurrent
                  ? "border-gold-border bg-gold/10"
                  : brief
                  ? "border-stroke bg-panel/90"
                  : "border-dashed border-stroke/70 bg-panel/40"
              }`}
            >
              {/* 頂部鏡位標題列 */}
              <div
                className={`flex items-center justify-between gap-1 border-b px-1.5 py-1 text-[10px] font-bold ${
                  isCurrent
                    ? "border-gold-border/60 bg-gold/15 text-gold-light"
                    : "border-stroke/80 bg-surface/80 text-zinc-300"
                }`}
              >
                <span className="truncate">{headerLabel}</span>
              </div>

              {!brief ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-1 px-1.5 py-5 text-center text-[10px] text-zinc-500">
                  <span>{emptyLabel}</span>
                </div>
              ) : (
                <>
                  {/* 靜態縮圖槽（嚴禁 <video>；點縮圖進燈箱 1x-3x 放大；支援 onError 友善降級） */}
                  <div
                    className={`relative aspect-[16/9] w-full overflow-hidden border-b border-stroke/70 ${
                      showThumb ? "bg-black" : "bg-obsidian"
                    }`}
                  >
                    {showThumb ? (
                      <button
                        type="button"
                        onClick={() =>
                          openLightbox({
                            url: safeThumbUrl,
                            title: `${headerLabel} · ${slotTag || brief.label}`,
                            subtitle: [
                              brief.lightingHint,
                              rawSummary.slice(0, 90),
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          })
                        }
                        title={t("點擊放大檢視連戲細節", "Tap to zoom continuity frame")}
                        className="group relative block h-full w-full cursor-zoom-in focus:outline-none focus-visible:ring-1 focus-visible:ring-gold focus-visible:ring-inset"
                      >
                        <img
                          src={safeThumbUrl}
                          alt={`${headerLabel} ${slotTag}`}
                          loading="lazy"
                          onError={() =>
                            setFailedThumbs((prev) =>
                              prev[safeThumbUrl] ? prev : { ...prev, [safeThumbUrl]: true }
                            )
                          }
                          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
                        />
                        <span className="pointer-events-none absolute top-1 left-1 rounded-sm bg-black/80 px-1 py-0.5 text-[9px] font-semibold text-[#F3F3F4] border border-white/15">
                          {getStatusPillText(brief.status, t)}
                        </span>
                        <span className="pointer-events-none absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-sm bg-black/75 text-[#D4BA82] border border-[#B3924D]/60">
                          <ZoomIn className="h-2.5 w-2.5" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-obsidian px-1 text-center">
                        {thumbFailed ? (
                          <>
                            <ImageOff className="h-3.5 w-3.5 text-zinc-500" />
                            <span className="text-[9px] text-zinc-400">
                              {t("縮圖無法載入", "Thumb unavailable")}
                            </span>
                          </>
                        ) : (
                          <>
                            {isCurrent ? (
                              <Sparkles className="h-3.5 w-3.5 text-gold-light" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 text-zinc-500" />
                            )}
                            <span className="text-[9px] text-zinc-400">
                              {isCurrent
                                ? t("待核准生成", "Awaiting run")
                                : getStatusPillText(brief.status, t)}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 鏡號、日夜光影標籤與精簡提示詞摘要 */}
                  <div className="flex min-w-0 flex-1 flex-col gap-1 p-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                      <span
                        className="truncate font-mono-tech text-[10px] font-bold text-ink max-w-full"
                        title={brief.label}
                      >
                        {slotTag || brief.label}
                      </span>
                      {renderTimeOfDayBadge(brief.timeOfDay, t)}
                    </div>

                    {brief.lightingHint && (
                      <div
                        className="truncate text-[9px] font-medium text-gold-light"
                        title={brief.lightingHint}
                      >
                        {brief.lightingHint}
                      </div>
                    )}

                    <p
                      className="line-clamp-2 break-words text-[10px] leading-snug text-zinc-300"
                      title={summaryText}
                    >
                      {summaryText}
                    </p>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
