import React from "react";
import type { JobRecord, QuoteResult } from "@studio/shared";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Film,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";
import { resolveFriendlyModelName } from "../utils/modelDisplay";
import { sanitizeSafeMediaUrl } from "../utils/safeMediaUrl";

const RECENT_NOTICE_TTL_MS = 5 * 60 * 1000;
const MAX_ERROR_DISPLAY_CHARS = 400;

function formatElapsed(startedIso: string | undefined, nowMs: number): string {
  if (!startedIso) return "0:00";
  const started = Date.parse(startedIso);
  if (!Number.isFinite(started)) return "0:00";
  const sec = Math.max(0, Math.floor((nowMs - started) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatRelativeTime(
  iso: string | undefined,
  nowMs: number,
  isEn: boolean
): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return isEn ? "just now" : "剛剛";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return isEn ? `${mins}m ago` : `${mins} 分鐘前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return isEn ? `${hrs}h ago` : `${hrs} 小時前`;
  const days = Math.floor(hrs / 24);
  return isEn ? `${days}d ago` : `${days} 天前`;
}

function formatJobCost(
  job: JobRecord,
  isEn: boolean,
  preferEstimate = false
): string {
  const credits = preferEstimate
    ? job.estimatedCredits
    : typeof job.creditsCharged === "number" && job.creditsCharged > 0
    ? job.creditsCharged
    : job.estimatedCredits;
  if (job.provider === "renoise" && typeof credits === "number") {
    return `${credits} ${isEn ? "pts" : "積分"}`;
  }
  return `$${job.estimatedUsd.toFixed(4)}`;
}

function formatQuoteCost(quote: QuoteResult, isEn: boolean): string {
  if (quote.provider === "renoise" && typeof quote.estimatedCredits === "number") {
    return `${quote.estimatedCredits} ${isEn ? "pts" : "積分"}`;
  }
  return `$${quote.estimatedUsd.toFixed(4)}`;
}

function getStageText(
  status: JobRecord["status"],
  isEn: boolean
): { short: string; detail: string } {
  switch (status) {
    case "QUEUED":
      return {
        short: isEn ? "Queued" : "已送出排隊",
        detail: isEn
          ? "Submitted to cloud queue — waiting for GPU worker..."
          : "已成功核准送出，正在排隊連線雲端算力…",
      };
    case "RUNNING":
      return {
        short: isEn ? "Generating" : "雲端生成中",
        detail: isEn
          ? "Rendering clip in cloud — will auto-save to Takes when ready."
          : "雲端算力生成中，完成後會自動匯入版本櫃並提醒您。",
      };
    case "DOWNLOADING":
      return {
        short: isEn ? "Downloading" : "下載落盤中",
        detail: isEn
          ? "Downloading finished output & extracting thumbnail..."
          : "生成完成，正在下載成片並擷取縮圖入庫…",
      };
    case "SUCCEEDED":
      return {
        short: isEn ? "Completed" : "已完成",
        detail: isEn ? "Saved to project takes." : "已匯入版本櫃，可立即審片。",
      };
    case "FAILED":
      return {
        short: isEn ? "Failed" : "生成失敗",
        detail: isEn ? "Generation failed." : "本次生成失敗，可查看原因後重試。",
      };
    case "REJECTED":
      return {
        short: isEn ? "Rejected ($0)" : "已駁回（未扣款）",
        detail: isEn ? "Rejected with zero charge." : "已駁回，未產生任何費用。",
      };
    default:
      return { short: status, detail: status };
  }
}

function useFriendlyJobHelpers() {
  const {
    nodes,
    presets,
    episodes,
    currentEpisodeId,
    setApprovalModalOpen,
    selectEpisode,
    setSelectedNodeId,
  } = useStudioStore();
  const openReviewRoom = useIdeaStore((s) => s.openReviewRoom);
  const { isEn } = useI18n();

  const resolveClipLabel = React.useCallback(
    (job: JobRecord) => {
      const node = nodes.find((n) => n.id === job.nodeId);
      return node?.data.label?.trim() || job.nodeId;
    },
    [nodes]
  );

  const resolveModelLabel = React.useCallback(
    (job: JobRecord) =>
      resolveFriendlyModelName(presets, job.modelId, job.presetId, isEn),
    [presets, isEn]
  );

  const openSucceededJob = React.useCallback(
    (job: JobRecord, onFallbackReview?: () => void) => {
      const resultNode = job.resultNodeId
        ? nodes.find((n) => n.type === "result" && n.id === job.resultNodeId)
        : undefined;
      const take =
        resultNode && resultNode.type === "result"
          ? resultNode.data.takes.find((tk) => tk.takeId === job.takeId) ??
            resultNode.data.takes[resultNode.data.takes.length - 1]
          : undefined;

      if (resultNode && resultNode.type === "result" && take) {
        const epId = job.episodeId || currentEpisodeId;
        const epName = episodes.find((e) => e.episodeId === epId)?.name;
        setApprovalModalOpen(false);
        openReviewRoom({
          projectId: job.projectId,
          episodeId: epId,
          episodeName: epName,
          nodeId: resultNode.id,
          nodeLabel: resultNode.data.label,
          originMeta: resultNode.data.originMeta,
          take,
        });
        return;
      }

      if (onFallbackReview) {
        setApprovalModalOpen(false);
        if (job.episodeId && job.episodeId !== currentEpisodeId) {
          void selectEpisode(job.episodeId).finally(() => onFallbackReview());
        } else {
          onFallbackReview();
        }
        return;
      }

      if (job.episodeId && job.episodeId !== currentEpisodeId) {
        void selectEpisode(job.episodeId).then(() => {
          if (job.resultNodeId) setSelectedNodeId(job.resultNodeId);
        });
        setApprovalModalOpen(false);
        return;
      }

      if (job.resultNodeId) {
        setSelectedNodeId(job.resultNodeId);
        setApprovalModalOpen(false);
      }
    },
    [
      nodes,
      currentEpisodeId,
      episodes,
      setApprovalModalOpen,
      openReviewRoom,
      selectEpisode,
      setSelectedNodeId,
    ]
  );

  return { resolveClipLabel, resolveModelLabel, openSucceededJob };
}

interface ActiveJobsStatusBarProps {
  /** 點擊「進度」或「查看／重試」時的動作（手機切到核准分頁、桌機開啟核准與進度視窗） */
  onOpenProgress: () => void;
  /** 當任務剛完成且當前畫布無該結果節點時的審片跳轉備援（手機切到成片審片分頁） */
  onOpenReviewFallback?: () => void;
}

/**
 * 全域常駐精簡生成狀態條（零 <video>、雙語、深淺雙主題高對比）
 * - 只要有 activeJobs（QUEUED / RUNNING / DOWNLOADING）就立刻在頂部呈現進度、階段與即時已耗時
 * - 剛完成或失敗（5 分鐘內）則顯示柔和完成／失敗通知條，附一鍵前往審片或重試，到期自動隱藏亦可手動關閉
 */
export function ActiveJobsStatusBar({
  onOpenProgress,
  onOpenReviewFallback,
}: ActiveJobsStatusBarProps) {
  const { activeJobs, recentJobs } = useStudioStore();
  const { t, isEn } = useI18n();
  const { resolveClipLabel, resolveModelLabel, openSucceededJob } =
    useFriendlyJobHelpers();

  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [dismissedNoticeKeys, setDismissedNoticeKeys] = React.useState<
    Record<string, true>
  >({});

  // 每次任務列表異動時同步基準時間，避免長時間閒置後切專案造成時差誤判
  React.useEffect(() => {
    setNowMs(Date.now());
  }, [recentJobs, activeJobs.length]);

  // 僅在有執行中任務時啟動每秒計時，零閒置消耗
  React.useEffect(() => {
    if (activeJobs.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeJobs.length]);

  // 依最新完成／更新時間（completedAt || updatedAt）挑選單一候選，避免重試較舊失敗任務被遮蔽
  const freshFinishedJob = React.useMemo(() => {
    if (activeJobs.length > 0) return null;
    let best: { job: JobRecord; key: string; ts: number } | null = null;
    for (const j of recentJobs) {
      if (j.status !== "SUCCEEDED" && j.status !== "FAILED") continue;
      const ts = Date.parse(j.completedAt || j.updatedAt);
      if (!Number.isFinite(ts)) continue;
      const key = `${j.jobId}:${j.status}:${j.updatedAt}`;
      if (dismissedNoticeKeys[key]) continue;
      if (!best || ts > best.ts) {
        best = { job: j, key, ts };
      }
    }
    if (!best) return null;
    const ageMs = nowMs - best.ts;
    if (ageMs > RECENT_NOTICE_TTL_MS) return null;
    return {
      job: best.job,
      key: best.key,
      remainingMs: Math.max(0, RECENT_NOTICE_TTL_MS - Math.max(0, ageMs)),
    };
  }, [activeJobs.length, recentJobs, dismissedNoticeKeys, nowMs]);

  // 滿 5 分鐘精準自動收起完成／失敗通知條
  React.useEffect(() => {
    if (!freshFinishedJob) return;
    const timer = window.setTimeout(
      () => setNowMs(Date.now()),
      freshFinishedJob.remainingMs + 50
    );
    return () => window.clearTimeout(timer);
  }, [freshFinishedJob]);

  if (activeJobs.length > 0) {
    const primary = activeJobs[0];
    const stage = getStageText(primary.status, isEn);
    const pct = Math.max(
      6,
      Math.min(
        100,
        primary.progressPct || (primary.status === "QUEUED" ? 8 : 14)
      )
    );
    const clipLabel = resolveClipLabel(primary);
    const modelLabel = resolveModelLabel(primary);
    const elapsed = formatElapsed(
      primary.approvedAt || primary.createdAt,
      nowMs
    );

    return (
      <div className="z-20 shrink-0 border-b border-gold-border bg-surface/95 backdrop-blur px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenProgress}
            className="flex min-w-0 flex-1 items-center gap-2 text-left group"
            title={t(
              "點擊查看完整生成進度",
              "Click to inspect full generation status"
            )}
          >
            <span className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech text-[10px] font-bold text-gold-light shrink-0">
              <Loader2 className="h-3 w-3 animate-spin text-gold" />
              {activeJobs.length > 1
                ? t(
                    `生成中 ${activeJobs.length} 條`,
                    `${activeJobs.length} Running`
                  )
                : t("已送出生成中", "Generating")}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate font-semibold text-ink group-hover:text-gold-light transition-colors">
                  {clipLabel}
                </span>
                <span className="hidden sm:inline shrink-0 text-[11px] text-zinc-400">
                  · {modelLabel}
                </span>
                <span className="hidden md:inline shrink-0 text-[11px] text-gold-light">
                  · {stage.short}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded-sm border border-stroke bg-obsidian">
                  <div
                    className="h-full bg-gold transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="font-mono-tech text-[10px] font-bold text-gold-light shrink-0">
                  {primary.progressPct}%
                </span>
                <span className="inline-flex items-center gap-0.5 font-mono-tech text-[10px] text-zinc-400 shrink-0">
                  <Clock className="h-2.5 w-2.5" />
                  {elapsed}
                </span>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenProgress}
            className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-panel px-2.5 py-1 text-[11px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors shrink-0"
          >
            <span>{t("進度", "Status")}</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </div>
    );
  }

  if (freshFinishedJob) {
    const { job, key } = freshFinishedJob;
    const isOk = job.status === "SUCCEEDED";
    const clipLabel = resolveClipLabel(job);
    const briefError =
      typeof job.error === "string"
        ? job.error.slice(0, MAX_ERROR_DISPLAY_CHARS)
        : "";

    return (
      <div
        className={`z-20 shrink-0 border-b px-3 py-1.5 text-xs backdrop-blur ${
          isOk
            ? "border-gold-border/80 bg-surface/95"
            : "border-signal/60 bg-surface/95"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {isOk ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-gold" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-signal-bright" />
            )}
            <span className="truncate font-semibold text-ink">
              {isOk
                ? t(`片段已生成完成：${clipLabel}`, `Clip finished: ${clipLabel}`)
                : t(`片段生成失敗：${clipLabel}`, `Clip failed: ${clipLabel}`)}
            </span>
            {!isOk && briefError && (
              <span className="hidden sm:inline truncate text-[11px] text-zinc-400">
                — {briefError}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isOk ? (
              <button
                type="button"
                onClick={() => openSucceededJob(job, onOpenReviewFallback)}
                className="chamfer-sm inline-flex items-center gap-1 bg-gold px-2.5 py-1 text-[11px] font-bold text-obsidian hover:bg-gold-light transition-colors"
              >
                <span>{t("立即審片", "Review Now")}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenProgress}
                className="chamfer-sm inline-flex items-center gap-1 border border-signal/60 bg-signal/15 px-2.5 py-1 text-[11px] font-semibold text-signal-bright hover:bg-signal/25 transition-colors"
              >
                <span>{t("查看／重試", "Inspect / Retry")}</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setDismissedNoticeKeys((prev) => ({ ...prev, [key]: true }))
              }
              title={t("關閉通知列", "Dismiss")}
              aria-label={t("關閉狀態提示條", "Dismiss status banner")}
              className="chamfer-sm p-1 text-zinc-400 hover:text-ink transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

interface RetryQuoteState {
  jobId: string;
  loading: boolean;
  quote?: QuoteResult;
  error?: string;
}

interface JobExecutionFeedProps {
  /** 點擊已完成任務「前往審片」若當前畫布無該結果節點時的備援動作 */
  onOpenReviewFallback?: () => void;
  /** 最多顯示幾筆近期完成／失敗／駁回紀錄（預設 6） */
  maxRecent?: number;
}

/**
 * 完整生成進度 ＋ 近期送出紀錄面板（掛載於手機「扣費核准」分頁與桌機 ApprovalModal 內）
 * - 核准送出後，卡片立即出現在「已送出・正在生成中」區，清楚展示三階段管線、百分比與已耗時
 * - 近期紀錄支援一鍵前往審片，以及失敗任務先免費重新試算即時報價再二次確認的「重新送出」（防誤扣費）
 */
export function JobExecutionFeed({
  onOpenReviewFallback,
  maxRecent = 6,
}: JobExecutionFeedProps) {
  const {
    currentProjectId,
    activeJobs,
    recentJobs,
    refreshProject,
    pushToast,
  } = useStudioStore();
  const { t, isEn } = useI18n();
  const { resolveClipLabel, resolveModelLabel, openSucceededJob } =
    useFriendlyJobHelpers();

  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [retryState, setRetryState] = React.useState<RetryQuoteState | null>(
    null
  );
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const retryingRef = React.useRef(false);
  const [brokenThumbs, setBrokenThumbs] = React.useState<Record<string, true>>(
    {}
  );

  const activeIds = React.useMemo(
    () => new Set(activeJobs.map((j) => j.jobId)),
    [activeJobs]
  );

  const historyJobs = React.useMemo(
    () =>
      recentJobs
        .filter(
          (j) =>
            j.status !== "AWAITING_APPROVAL" &&
            j.status !== "QUOTED" &&
            !activeIds.has(j.jobId)
        )
        .slice(0, maxRecent),
    [recentJobs, activeIds, maxRecent]
  );

  React.useEffect(() => {
    setNowMs(Date.now());
  }, [recentJobs, activeJobs.length]);

  React.useEffect(() => {
    if (activeJobs.length > 0) {
      setNowMs(Date.now());
      const id = window.setInterval(() => setNowMs(Date.now()), 1000);
      return () => window.clearInterval(id);
    }
    if (historyJobs.length > 0) {
      const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
      return () => window.clearInterval(id);
    }
    return undefined;
  }, [activeJobs.length, historyJobs.length]);

  const handlePrepareRetry = async (job: JobRecord) => {
    if (!currentProjectId) return;
    setRetryState({ jobId: job.jobId, loading: true });
    try {
      const liveQuote = await api.quoteNode(
        currentProjectId,
        job.nodeId,
        job.episodeId
      );
      setRetryState({ jobId: job.jobId, loading: false, quote: liveQuote });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err ?? "");
      setRetryState({
        jobId: job.jobId,
        loading: false,
        error: rawMsg.trim() || "Live quote failed",
      });
    }
  };

  const handleConfirmRetry = async (job: JobRecord) => {
    if (!currentProjectId || retryingRef.current) return;
    if (
      !retryState ||
      retryState.jobId !== job.jobId ||
      retryState.loading ||
      !retryState.quote
    ) {
      return;
    }
    if (job.providerMode === "mock" && retryState.quote.providerMode === "live") {
      return;
    }
    retryingRef.current = true;
    setRetryingId(job.jobId);
    try {
      await api.approveJob(currentProjectId, job.jobId);
      await refreshProject(currentProjectId, true);
      setRetryState(null);
      pushToast(
        "success",
        t(
          `已重新送出「${resolveClipLabel(job)}」，請於上方即時狀態欄追蹤進度！`,
          `Re-submitted "${resolveClipLabel(job)}" — track live progress above!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      retryingRef.current = false;
      setRetryingId(null);
    }
  };

  if (activeJobs.length === 0 && historyJobs.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* 區塊 1：已送出・生成中任務 */}
      {activeJobs.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-gold-light">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />
              <span>
                {t("已送出・正在生成中", "Submitted · Generating Now")} (
                {activeJobs.length})
              </span>
            </div>
            <span className="text-[11px] text-zinc-400">
              {t("背景執行中，可安心切換頁面", "Runs in background")}
            </span>
          </div>

          <div className="space-y-2.5">
            {activeJobs.map((job) => {
              const stage = getStageText(job.status, isEn);
              const clipLabel = resolveClipLabel(job);
              const modelLabel = resolveModelLabel(job);
              const pct = Math.max(
                6,
                Math.min(
                  100,
                  job.progressPct || (job.status === "QUEUED" ? 8 : 14)
                )
              );
              const elapsed = formatElapsed(
                job.approvedAt || job.createdAt,
                nowMs
              );
              const stepIdx =
                job.status === "QUEUED"
                  ? 0
                  : job.status === "RUNNING"
                  ? 1
                  : 2;

              return (
                <div
                  key={job.jobId}
                  className="chamfer-card gold-border-glow border border-gold-border bg-panel p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className="flex items-center gap-1.5 font-bold text-ink"
                        title={`${clipLabel} (${job.nodeId})`}
                      >
                        {job.nodeType === "video_gen" ? (
                          <Film className="h-3.5 w-3.5 shrink-0 text-gold" />
                        ) : (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-gold" />
                        )}
                        <span className="truncate">{clipLabel}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-400">
                        <span>{modelLabel}</span>
                        <span>·</span>
                        <span className="font-mono-tech uppercase text-gold-light">
                          {job.provider} · {job.providerMode}
                        </span>
                      </div>
                    </div>

                    <div className="chamfer-sm border border-gold-border bg-gold/10 px-2.5 py-1 text-right shrink-0">
                      <div className="font-mono-tech text-xs font-bold text-gold-light">
                        {formatJobCost(job, isEn, true)}
                      </div>
                      <div className="inline-flex items-center gap-1 font-mono-tech text-[10px] text-zinc-400">
                        <Clock className="h-2.5 w-2.5" />
                        {elapsed}
                      </div>
                    </div>
                  </div>

                  {/* 三階段可視化管線 */}
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    {(
                      [
                        t("1. 已核准送出", "1. Queued"),
                        t("2. 雲端生成中", "2. Rendering"),
                        t("3. 下載入庫", "3. Saving"),
                      ] as const
                    ).map((label, idx) => {
                      const done = idx < stepIdx;
                      const current = idx === stepIdx;
                      return (
                        <div
                          key={label}
                          className={`chamfer-sm flex items-center justify-center gap-1 border px-1.5 py-1 font-medium ${
                            current
                              ? "border-gold bg-gold/15 text-gold-light font-bold"
                              : done
                              ? "border-gold-border/60 bg-obsidian text-ink"
                              : "border-stroke bg-obsidian/60 text-zinc-500"
                          }`}
                        >
                          {current && (
                            <span className="h-1.5 w-1.5 rounded-full bg-gold animate-pulse shrink-0" />
                          )}
                          {done && (
                            <CheckCircle2 className="h-2.5 w-2.5 text-gold shrink-0" />
                          )}
                          <span className="truncate">{label}</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* 進度條與說明 */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-zinc-300">{stage.detail}</span>
                      <span className="font-mono-tech font-bold text-gold-light shrink-0">
                        {job.progressPct}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-sm border border-stroke bg-obsidian">
                      <div
                        className="h-full bg-gold transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono-tech text-[10px] text-zinc-500">
                    <span className="truncate">Job: {job.jobId}</span>
                    {job.providerJobId && (
                      <span className="truncate">
                        Cloud ID: {job.providerJobId}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 區塊 2：近期送出紀錄（已完成／失敗／駁回） */}
      {historyJobs.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-gold" />
              <span>{t("近期送出紀錄", "Recent Submissions")}</span>
            </div>
            <span className="font-mono-tech text-[10px] text-zinc-500">
              {historyJobs.length}
            </span>
          </div>

          <div className="space-y-2">
            {historyJobs.map((job) => {
              const clipLabel = resolveClipLabel(job);
              const modelLabel = resolveModelLabel(job);
              const relTime = formatRelativeTime(
                job.completedAt || job.updatedAt,
                nowMs,
                isEn
              );
              const isOk = job.status === "SUCCEEDED";
              const isFailed = job.status === "FAILED";
              const safeThumbUrl = isOk
                ? sanitizeSafeMediaUrl(job.thumbHttpUrl, currentProjectId)
                : undefined;
              const thumbKey = safeThumbUrl
                ? `${job.jobId}:${safeThumbUrl}`
                : "";
              const showThumb = Boolean(safeThumbUrl) && !brokenThumbs[thumbKey];
              const briefError =
                typeof job.error === "string"
                  ? job.error.slice(0, MAX_ERROR_DISPLAY_CHARS)
                  : "";
              const activeRetry =
                retryState?.jobId === job.jobId ? retryState : null;
              const isMockToLiveUpgrade = Boolean(
                activeRetry?.quote &&
                  job.providerMode === "mock" &&
                  activeRetry.quote.providerMode === "live"
              );

              return (
                <div
                  key={job.jobId}
                  className={`chamfer-sm border bg-panel p-2.5 text-xs space-y-2 ${
                    isFailed
                      ? "border-signal/60"
                      : isOk
                      ? "border-stroke"
                      : "border-stroke/70 opacity-85"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {showThumb && safeThumbUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          openSucceededJob(job, onOpenReviewFallback)
                        }
                        className="h-11 w-16 shrink-0 overflow-hidden rounded-sm border border-stroke bg-obsidian"
                        title={t("點擊前往審片", "Open in Review Room")}
                      >
                        <img
                          src={safeThumbUrl}
                          alt={clipLabel}
                          loading="lazy"
                          onError={() =>
                            setBrokenThumbs((prev) => ({
                              ...prev,
                              [thumbKey]: true,
                            }))
                          }
                          className="h-full w-full object-cover"
                        />
                      </button>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span
                          className="truncate font-semibold text-ink"
                          title={`${clipLabel} (${job.nodeId})`}
                        >
                          {clipLabel}
                        </span>
                        <span
                          className={`chamfer-sm inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold shrink-0 ${
                            isOk
                              ? "border-gold-border bg-gold/10 text-gold-light"
                              : isFailed
                              ? "border-signal/60 bg-signal/15 text-signal-bright"
                              : "border-stroke bg-obsidian text-zinc-400"
                          }`}
                        >
                          {isOk && (
                            <CheckCircle2 className="h-2.5 w-2.5 text-gold" />
                          )}
                          {isFailed && <AlertTriangle className="h-2.5 w-2.5" />}
                          {!isOk && !isFailed && (
                            <XCircle className="h-2.5 w-2.5" />
                          )}
                          {getStageText(job.status, isEn).short}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-zinc-400">
                        <span className="truncate">{modelLabel}</span>
                        <span>·</span>
                        <span className="font-mono-tech">
                          {job.status === "REJECTED"
                            ? "$0"
                            : formatJobCost(job, isEn, isFailed)}
                        </span>
                        {relTime && (
                          <>
                            <span>·</span>
                            <span>{relTime}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {isFailed && briefError && (
                    <div className="rounded-sm border border-signal/40 bg-obsidian px-2 py-1.5 text-[11px] text-zinc-300 line-clamp-3 break-words">
                      {briefError}
                    </div>
                  )}

                  {isOk && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="font-mono-tech text-[10px] text-zinc-500 truncate">
                        {job.takeId ? `${job.takeId} · ` : ""}
                        {job.jobId}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          openSucceededJob(job, onOpenReviewFallback)
                        }
                        className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors shrink-0"
                      >
                        <span>{t("前往審片", "Review")}</span>
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                  {isFailed && (
                    <div className="space-y-2 pt-0.5">
                      {activeRetry?.error && (
                        <div className="rounded-sm border border-signal/50 bg-signal/10 px-2 py-1 text-[11px] text-signal-bright">
                          {t("即時報價失敗：", "Live quote failed: ")}
                          {activeRetry.error.slice(0, 180)}
                        </div>
                      )}
                      {isMockToLiveUpgrade && (
                        <div className="rounded-sm border border-gold-border bg-gold/10 px-2 py-1 text-[11px] text-gold-light">
                          {t(
                            "原任務為 MOCK 模式，現已切至 LIVE 正式扣費；為防止誤扣，請回到畫布節點重新試算並發起。",
                            "Original job failed in MOCK mode while studio is now LIVE. Re-quote and run from the canvas node to prevent accidental spend."
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-tech text-[10px] text-zinc-500 truncate">
                          {job.jobId}
                        </span>
                        {activeRetry ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={retryingId === job.jobId}
                              onClick={() => setRetryState(null)}
                              className="chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300"
                            >
                              {t("取消", "Cancel")}
                            </button>
                            {!isMockToLiveUpgrade && !activeRetry.error && (
                              <button
                                type="button"
                                disabled={
                                  activeRetry.loading ||
                                  !activeRetry.quote ||
                                  retryingId === job.jobId
                                }
                                onClick={() => void handleConfirmRetry(job)}
                                className="chamfer-sm inline-flex items-center gap-1 bg-gold px-2.5 py-1 text-[11px] font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                              >
                                {activeRetry.loading ||
                                retryingId === job.jobId ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="h-3 w-3" />
                                )}
                                {activeRetry.loading
                                  ? t("試算即時費用中…", "Quoting live cost...")
                                  : activeRetry.quote
                                  ? t(
                                      `確認重試（${activeRetry.quote.providerMode.toUpperCase()} · ${formatQuoteCost(
                                        activeRetry.quote,
                                        false
                                      )}）`,
                                      `Confirm Retry (${activeRetry.quote.providerMode.toUpperCase()} · ${formatQuoteCost(
                                        activeRetry.quote,
                                        true
                                      )})`
                                    )
                                  : t("確認重試", "Confirm Retry")}
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handlePrepareRetry(job)}
                            className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-panel-high px-2.5 py-1 text-[11px] font-semibold text-gold-light hover:border-gold transition-colors shrink-0"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{t("重新送出", "Retry")}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
