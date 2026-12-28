import React from "react";
import type { AgentEngineId, AgentRunRecord, IdeaStage } from "@studio/shared";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  Square,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { api } from "../../api";
import { useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";

interface AgentDispatchDockProps {
  projectId: string;
  ideaId: string;
  stage: IdeaStage;
  primaryLabel: string;
  disabled?: boolean;
  disabledHint?: string;
  summaryText?: string;
  onDispatch: (engine: AgentEngineId, model: string, profile: string) => Promise<void>;
  compact?: boolean;
}

export function AgentDispatchDock({
  projectId,
  ideaId,
  stage,
  primaryLabel,
  disabled,
  disabledHint,
  summaryText,
  onDispatch,
  compact,
}: AgentDispatchDockProps) {
  const {
    agents,
    selectedEngine,
    selectedModelByEngine,
    selectedProfileByEngine,
    activeRunsByStage,
    streamTextByRunId,
    heartbeatByRunId,
    bundle,
    setSelectedEngine,
    setSelectedModel,
    setSelectedProfile,
    refreshAgentsStatus,
    trackRun,
  } = useIdeaStore();
  const { activeStyle, setStyleModalOpen, pushToast } = useStudioStore();

  const [advOpen, setAdvOpen] = React.useState(false);
  const [streamOpen, setStreamOpen] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const { t, isEn } = useI18n();

  const activeRun: AgentRunRecord | undefined = activeRunsByStage[stage];
  const lastFailedRun = React.useMemo(
    () =>
      !activeRun
        ? bundle?.recentRuns.find(
            (r) => r.stage === stage && (r.status === "FAILED" || r.status === "CANCELLED")
          )
        : undefined,
    [activeRun, bundle?.recentRuns, stage]
  );

  const visibleEngines = React.useMemo(
    () =>
      agents.length > 0
        ? agents
        : [
            {
              engineId: "openai_compatible" as AgentEngineId,
              displayName: "LLM API",
              status: "online" as const,
              activeRunCount: 0,
              maxConcurrency: 2,
              queuedCount: 0,
              defaultModel: "default",
              availableModels: ["default"],
              availableProfiles: ["default"],
              hint: "",
              lastCheckedAt: "",
            },
          ],
    [agents]
  );

  const curInfo =
    visibleEngines.find((a) => a.engineId === selectedEngine) ?? visibleEngines[0];
  const hermesInfo = visibleEngines.find((a) => a.engineId === "hermes");

  React.useEffect(() => {
    if (
      agents.length > 0 &&
      !agents.some((a) => a.engineId === selectedEngine)
    ) {
      setSelectedEngine(agents[0].engineId);
    }
  }, [agents, selectedEngine, setSelectedEngine]);

  const currentModel = selectedModelByEngine[selectedEngine] || "default";
  const currentProfile = selectedProfileByEngine[selectedEngine] || "default";
  const displayModel =
    currentModel === "default" ? curInfo?.defaultModel || "default" : currentModel;

  const statusColor = (st?: string, isLightBg = false) => {
    if (st === "online") return isLightBg ? "bg-obsidian" : "bg-gold";
    if (st === "busy") return isLightBg ? "bg-obsidian animate-pulse" : "bg-gold-light animate-pulse";
    if (st === "degraded") return "bg-signal-bright";
    return "bg-signal";
  };

  const handleRunClick = async () => {
    if (submitting || activeRun || disabled) return;
    setSubmitting(true);
    try {
      await onDispatch(selectedEngine, currentModel, currentProfile);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeRun) return;
    try {
      await api.cancelIdeaRun(projectId, ideaId, activeRun.runId);
      pushToast(
        "info",
        t(
          "已發送終止指令，正在清理進程組...",
          "Cancellation sent; cleaning up process group..."
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleRetryOther = async (run: AgentRunRecord) => {
    const fallback = visibleEngines.find((a) => a.engineId !== run.engine)?.engineId ?? run.engine;
    try {
      const res = await api.retryIdeaRun(projectId, ideaId, run.runId, {
        overrideEngine: fallback,
      });
      trackRun(res.run);
      setSelectedEngine(fallback);
      pushToast(
        "info",
        t(
          `已改派 ${fallback.toUpperCase()} 重新執行！`,
          `Re-dispatched to ${fallback.toUpperCase()}!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const hb = activeRun ? heartbeatByRunId[activeRun.runId] : undefined;
  const rawStream = activeRun ? streamTextByRunId[activeRun.runId] || "" : "";
  const lockedLook = activeStyle?.activeFilmLook ?? null;
  const lockedCamCount = activeStyle?.activeCameraStyles.length ?? 0;
  const hasDirectorNote = Boolean(activeStyle?.profile.customDirectorNote.trim());
  const hasLockedStyle = Boolean(lockedLook || lockedCamCount > 0 || hasDirectorNote);

  return (
    <div className="shrink-0 border-t border-stroke bg-surface/95 backdrop-blur px-3 py-2.5 sm:px-4 space-y-2">
      {/* 鎖定電影風格與鏡頭語言參照提示膠囊（點擊即切換） */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setStyleModalOpen(true)}
          className={`inline-flex w-full sm:w-auto items-center justify-between sm:justify-start gap-2 chamfer-sm border px-2.5 py-1 text-[11px] transition-colors ${
            hasLockedStyle
              ? "border-gold-border bg-gold/10 text-gold-light hover:border-gold hover:bg-gold/15"
              : "border-stroke bg-obsidian text-zinc-400 hover:border-gold-border hover:text-gold"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {hasLockedStyle ? (
              <Lock className="h-3 w-3 shrink-0 text-gold" />
            ) : (
              <Palette className="h-3 w-3 shrink-0" />
            )}
            <span className="truncate">
              {hasLockedStyle
                ? `${t("AI 編導自動參照：", "Active Style: ")}${
                    lockedLook
                      ? isEn && lockedLook.enName
                        ? lockedLook.enName
                        : lockedLook.name
                      : t("自訂影調", "Custom")
                  }${
                    lockedCamCount > 0
                      ? isEn
                        ? ` + ${lockedCamCount} cam${lockedCamCount > 1 ? "s" : ""}`
                        : ` ＋ ${lockedCamCount} 種運鏡`
                      : ""
                  }${hasDirectorNote ? t(" ＋ 導演備註", " + Note") : ""}`
                : t(
                    "尚未鎖定電影／鏡頭風格（點此選定，AI 編導將自動參照）",
                    "No visual style locked (click to select from 34 looks × 32 cameras)"
                  )}
            </span>
          </span>
          <span className="shrink-0 font-mono-tech text-[10px] text-gold">
            {hasLockedStyle ? t("切換 ▸", "Change ▸") : t("選擇 ▸", "Select ▸")}
          </span>
        </button>
      </div>
      {/* 進行中進度條 */}
      {activeRun && (
        <div className="chamfer-sm border border-gold-border bg-gold/10 p-2.5 space-y-2 text-xs gold-border-glow">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="h-4 w-4 animate-spin text-gold shrink-0" />
              <span className="font-semibold text-gold-light truncate">
                <span className="font-mono-tech text-gold">{activeRun.engine.toUpperCase()}</span> ·{" "}
                {activeRun.phaseText}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono-tech text-zinc-200">
              {activeRun.clipProgress && (
                <span className="border border-gold-border bg-obsidian px-1.5 py-0.5 text-gold">
                  {activeRun.clipProgress.clipId} ({activeRun.clipProgress.current}/
                  {activeRun.clipProgress.total})
                </span>
              )}
              <span>
                {hb ? `${hb.elapsedSec}s` : ""} ·{" "}
                {Math.max(0.1, (activeRun.bytesReceived || 0) / 1024).toFixed(1)} KB
              </span>
              <button
                onClick={() => setStreamOpen((v) => !v)}
                className="chamfer-sm border border-gold-border bg-obsidian px-2 py-0.5 text-[10px] text-gold hover:bg-panel-high"
              >
                {t("即時輸出", "Live Output")} {streamOpen ? "▴" : "▾"}
              </button>
              <button
                onClick={() => void handleCancel()}
                className="inline-flex items-center gap-1 chamfer-sm bg-signal px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-signal-bright transition-colors"
              >
                <Square className="h-2.5 w-2.5" />
                {t("取消", "Cancel")}
              </button>
            </div>
          </div>

          <div className="h-1.5 w-full overflow-hidden bg-obsidian border border-stroke">
            <div
              className="h-full bg-gold transition-all duration-300"
              style={{ width: `${Math.max(8, activeRun.progressPct)}%` }}
            />
          </div>

          {streamOpen && (
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-sm border border-stroke bg-obsidian p-2 font-mono-tech text-[11px] text-zinc-300">
              {rawStream ||
                t("（等待模型首個輸出字節...）", "(Waiting for first output token...)")}
            </pre>
          )}
        </div>
      )}

      {/* 最近失敗提示與一鍵改派另一引擎 */}
      {lastFailedRun && !activeRun && (
        <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-signal bg-signal/15 px-2.5 py-1.5 text-[11px] text-ink">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-signal-bright" />
            <span className="truncate">
              {t("上次 ", "Previous ")}
              <span className="font-mono-tech">{lastFailedRun.engine.toUpperCase()}</span>
              {t(" 執行中斷：", " run interrupted: ")}
              {lastFailedRun.error || t("未知錯誤", "Unknown error")}
            </span>
          </div>
          {lastFailedRun.canRetryWithOtherEngine && visibleEngines.length > 1 && (
            <button
              onClick={() => void handleRetryOther(lastFailedRun)}
              className="shrink-0 chamfer-sm bg-signal px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-signal-bright transition-colors"
            >
              {t("切換引擎重試", "Switch Engine & Retry")}
            </button>
          )}
        </div>
      )}

      {/* 進階模型／Profile 選單（展開時露出，不佔常駐空間） */}
      {advOpen && (
        <div className="flex flex-wrap items-center gap-2 chamfer-sm border border-stroke bg-panel p-2.5 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-400">{t("模型：", "Model: ")}</span>
            <select
              value={currentModel}
              onChange={(e) => setSelectedModel(selectedEngine, e.target.value)}
              className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-xs font-mono-tech text-ink focus:border-gold focus:outline-none"
            >
              {(curInfo?.availableModels ?? ["default"]).map((m) => (
                <option key={m} value={m}>
                  {m === "default"
                    ? t(
                        `預設 (${curInfo?.defaultModel || "auto"})`,
                        `Default (${curInfo?.defaultModel || "auto"})`
                      )
                    : m}
                </option>
              ))}
            </select>
          </div>
          {selectedEngine === "hermes" && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-zinc-400">{t("Profile：", "Profile: ")}</span>
              <select
                value={currentProfile}
                onChange={(e) => setSelectedProfile("hermes", e.target.value)}
                className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-xs font-mono-tech text-ink focus:border-gold focus:outline-none"
              >
                {(hermesInfo?.availableProfiles ?? ["default", "writer", "reviewer"]).map((p) => (
                  <option key={p} value={p}>
                    {p === "default" ? t("主設定 (default)", "Default profile") : p}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            onClick={() => void refreshAgentsStatus(true)}
            className="ml-auto inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
          >
            <RefreshCw className="h-3 w-3" />
            {t("刷新狀態", "Refresh Status")}
          </button>
          {curInfo?.hint && (
            <div className="w-full text-[11px] text-zinc-400">{curInfo.hint}</div>
          )}
        </div>
      )}

      {/* 主操作列：誠實額度標章 + 雙引擎黑金／純白高反差切換 + 派工按鈕 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {/* 編導引擎切換器（自動顯示已設定之 OpenAI-Compatible API 與選配 CLI 引擎） */}
          <div className="inline-flex items-center chamfer-sm border border-stroke bg-obsidian p-0.5 text-xs">
            {visibleEngines.map((info, idx) => {
              const active = selectedEngine === info.engineId;
              return (
                <button
                  key={info.engineId}
                  type="button"
                  onClick={() => setSelectedEngine(info.engineId)}
                  className={`inline-flex items-center gap-1.5 chamfer-sm px-2.5 py-1.5 font-semibold transition-colors ${
                    active
                      ? idx === 0
                        ? "bg-gold text-obsidian"
                        : "bg-ink text-obsidian"
                      : "text-zinc-400 hover:text-ink"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${statusColor(info.status, active)}`}
                  />
                  <Bot className="h-3.5 w-3.5" />
                  <span className="font-mono-tech">
                    {info.engineId === "openai_compatible"
                      ? info.displayName || "LLM API"
                      : info.displayName}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setAdvOpen((v) => !v)}
              title={t(
                "切換模型／Profile 與查看引擎狀態",
                "Switch model / profile and view engine status"
              )}
              className="px-1.5 py-1.5 text-zinc-400 hover:text-gold transition-colors"
            >
              {advOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {!compact && (
            <div className="hidden md:flex flex-col text-[10px] leading-tight text-zinc-400">
              <span className="inline-flex items-center gap-1 text-zinc-300">
                <CheckCircle2 className="h-3 w-3 text-gold" />
                {t(
                  "文字推理編導（耗文字模型額度 · 零生圖／零生片／零 Renoise 積分）",
                  "Text director LLM (uses LLM quota · 0 image/video/Renoise credits)"
                )}
              </span>
              <span className="font-mono-tech text-zinc-500">
                {selectedEngine.toUpperCase()} · {displayModel}
                {summaryText ? `${t(" ｜ ", " | ")}${summaryText}` : ""}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {disabled && disabledHint && (
            <span className="hidden sm:inline text-[11px] text-gold/90">
              {disabledHint}
            </span>
          )}
          <button
            type="button"
            disabled={submitting || Boolean(activeRun) || disabled}
            onClick={() => void handleRunClick()}
            className="inline-flex items-center justify-center gap-1.5 chamfer-sm bg-gold px-4 py-2 text-xs sm:text-sm font-bold text-obsidian gold-border-glow hover:bg-gold-light disabled:opacity-40 min-h-[40px] transition-colors"
          >
            {submitting || activeRun ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>{primaryLabel}</span>
          </button>
        </div>
      </div>

      {/* 手機端極簡誠實額度提示（單行不佔空間） */}
      <div className="md:hidden flex items-center justify-between text-[10px] text-zinc-400">
        <span className="truncate font-mono-tech">
          {t("文字推理（零生圖生片積分）· ", "Text LLM only (0 media credits) · ")}
          {selectedEngine.toUpperCase()} · {displayModel}
        </span>
        {summaryText && <span className="shrink-0 text-gold ml-2">{summaryText}</span>}
      </div>
    </div>
  );
}
