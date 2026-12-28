import React from "react";
import { ShieldAlert, CheckCircle2, XCircle, X, AlertTriangle, Loader2 } from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";
import { resolveFriendlyModelName } from "../utils/modelDisplay";
import { ApprovalCameraStrip } from "./ApprovalCameraStrip";
import { ApprovalContinuityStrip } from "./ApprovalContinuityStrip";
import { JobExecutionFeed } from "./ActiveJobsPanel";

export function ApprovalModal() {
  const {
    approvalModalOpen,
    setApprovalModalOpen,
    currentProjectId,
    nodes,
    pendingApprovals,
    activeJobs,
    recentJobs,
    presets,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const busyJobRef = React.useRef<string | null>(null);
  const { t, isEn } = useI18n();

  React.useEffect(() => {
    if (!approvalModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // 若燈箱正在前景開啟，讓燈箱優先處理 Esc，不可連帶誤關本視窗
        if (useIdeaStore.getState().lightboxImage) return;
        e.preventDefault();
        setApprovalModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [approvalModalOpen, setApprovalModalOpen]);

  if (!approvalModalOpen || !currentProjectId) return null;

  const resolveClipLabel = (nodeId: string) =>
    nodes.find((n) => n.id === nodeId)?.data.label?.trim() || nodeId;

  const handleApprove = async (jobId: string, nodeId: string) => {
    if (busyJobRef.current === jobId) return;
    busyJobRef.current = jobId;
    setBusyId(jobId);
    try {
      await api.approveJob(currentProjectId, jobId);
      await refreshProject(currentProjectId, true);
      const label = resolveClipLabel(nodeId);
      pushToast(
        "success",
        t(
          `已核准並送出「${label}」，可於下方與頂部狀態欄即時追蹤生成進度！`,
          `Approved & submitted "${label}" — track live progress below or in the top status bar!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      if (busyJobRef.current === jobId) busyJobRef.current = null;
      setBusyId(null);
    }
  };

  const handleReject = async (jobId: string) => {
    setBusyId(jobId);
    try {
      await api.rejectJob(
        currentProjectId,
        jobId,
        t("使用者於審核佇列駁回", "Rejected by user from approval queue")
      );
      await refreshProject(currentProjectId, true);
      pushToast(
        "info",
        t(`已駁回任務 ${jobId}（未扣款）`, `Rejected job ${jobId} (no charge)`)
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const hasHistoryOrActive =
    activeJobs.length > 0 ||
    recentJobs.some(
      (j) => j.status !== "AWAITING_APPROVAL" && j.status !== "QUOTED"
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={() => setApprovalModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="chamfer-card gold-border-glow flex max-h-[90dvh] w-full max-w-2xl flex-col border border-gold-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-4 sm:px-5 py-3.5 gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink">
            <ShieldAlert className="h-4 w-4 text-gold shrink-0" />
            <span>{t("扣費核准與生成進度", "Approvals & Live Jobs")}</span>
            <span className="chamfer-sm border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech text-[11px] text-gold-light">
              {t("待審核", "Pending")} {pendingApprovals.length}
            </span>
            {activeJobs.length > 0 && (
              <span className="chamfer-sm inline-flex items-center gap-1 border border-gold bg-gold px-2 py-0.5 font-mono-tech text-[11px] font-bold text-obsidian">
                <Loader2 className="h-3 w-3 animate-spin" />
                {t("生成中", "Running")} {activeJobs.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setApprovalModalOpen(false)}
            title={t("關閉 (Esc)", "Close (Esc)")}
            aria-label={t("關閉核准視窗", "Close approval dialog")}
            className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">
          {pendingApprovals.length === 0 ? (
            <div
              className={`chamfer-sm border border-dashed border-stroke text-center text-xs text-zinc-400 ${
                hasHistoryOrActive ? "py-3.5 px-3" : "py-12"
              }`}
            >
              {t(
                "目前沒有待核准的新請求。",
                "No pending paid generation requests."
              )}
              {activeJobs.length > 0 && (
                <span className="ml-1.5 text-gold-light">
                  {t(
                    "已核准的片段正在下方即時生成中。",
                    "Approved clips are generating live below."
                  )}
                </span>
              )}
            </div>
          ) : (
            pendingApprovals.map((job) => {
              const clipLabel = resolveClipLabel(job.nodeId);
              const modelName = resolveFriendlyModelName(
                presets,
                job.modelId,
                job.presetId,
                isEn
              );
              return (
                <div
                  key={job.jobId}
                  className="chamfer-card border border-stroke bg-panel p-3 sm:p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div
                        className="font-bold text-ink truncate"
                        title={`${clipLabel} · ${job.nodeId} · ${job.modelId}`}
                      >
                        {t(`${clipLabel}（${modelName}）`, `${clipLabel} (${modelName})`)}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {t("發起者：", "By: ")}
                        <span className="font-mono-tech text-gold-light">{job.requestedBy}</span> ·{" "}
                        {t("模式：", "Mode: ")}
                        <span className="uppercase font-mono-tech text-zinc-200">
                          {job.providerMode}
                        </span>{" "}
                        · {t("Job：", "Job: ")}
                        <span className="font-mono-tech">{job.jobId}</span>
                      </div>
                    </div>
                    <div className="chamfer-sm border border-gold-border bg-gold/10 px-3 py-1.5 text-right shrink-0">
                      <div className="text-[10px] text-zinc-300">
                        {job.provider === "renoise"
                          ? t("預估消耗（Renoise）", "Estimated (Renoise)")
                          : t("預估費用（Venice）", "Estimated (Venice)")}
                      </div>
                      <div className="font-mono-tech text-sm font-bold text-gold-light">
                        {job.provider === "renoise" && typeof job.estimatedCredits === "number"
                          ? `${job.estimatedCredits} ${t("積分", "pts")}`
                          : `$${job.estimatedUsd.toFixed(4)} USD`}
                      </div>
                    </div>
                  </div>

                  {job.quoteSnapshot.warnings.length > 0 && (
                    <div className="chamfer-sm border border-gold-border/60 bg-gold/10 p-2.5 space-y-1 text-[11px] text-ink">
                      {job.quoteSnapshot.warnings.map((w, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gold" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="border border-stroke bg-obsidian p-2.5 space-y-1">
                    <div className="text-[10px] text-zinc-500">
                      {t("原樣提示詞與解析參數：", "Verbatim Prompt & Resolved Parameters:")}
                    </div>
                    <div className="max-h-44 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-zinc-200">
                      {job.quoteSnapshot.resolvedPrompt || t("（無提示詞）", "(No prompt)")}
                    </div>
                    <pre className="mt-1 overflow-x-auto font-mono-tech text-[10px] text-zinc-400">
                      {JSON.stringify(job.quoteSnapshot.resolvedParams, null, 2)}
                    </pre>
                  </div>

                  <ApprovalCameraStrip nodeId={job.nodeId} />

                  <ApprovalContinuityStrip
                    continuity={job.continuityContext}
                    fallbackPrompt={job.quoteSnapshot.resolvedPrompt}
                  />

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyId === job.jobId}
                      onClick={() => void handleReject(job.jobId)}
                      className="chamfer-sm inline-flex items-center gap-1.5 border border-signal/60 bg-signal/15 px-3.5 py-2 font-semibold text-signal-bright hover:bg-signal/25 disabled:opacity-40 transition-colors"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      {t("駁回（不扣款）", "Reject ($0)")}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === job.jobId}
                      onClick={() => void handleApprove(job.jobId, job.nodeId)}
                      className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
                    >
                      {busyId === job.jobId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {busyId === job.jobId
                        ? t("正在送出…", "Submitting...")
                        : t("核准並立即執行", "Approve & Run")}
                    </button>
                  </div>
                </div>
              );
            })
          )}

          <JobExecutionFeed />
        </div>
      </div>
    </div>
  );
}
