import React from "react";
import { ShieldAlert, CheckCircle2, XCircle, X, AlertTriangle } from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useStudioStore } from "../store";

export function ApprovalModal() {
  const {
    approvalModalOpen,
    setApprovalModalOpen,
    currentProjectId,
    pendingApprovals,
    refreshProject,
    pushToast,
  } = useStudioStore();

  const [busyId, setBusyId] = React.useState<string | null>(null);
  const { t } = useI18n();

  if (!approvalModalOpen || !currentProjectId) return null;

  const handleApprove = async (jobId: string) => {
    setBusyId(jobId);
    try {
      await api.approveJob(currentProjectId, jobId);
      await refreshProject(currentProjectId, true);
      pushToast("success", `已核准任務 ${jobId}，開始執行！`);
      if (pendingApprovals.length <= 1) {
        setApprovalModalOpen(false);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (jobId: string) => {
    setBusyId(jobId);
    try {
      await api.rejectJob(currentProjectId, jobId, "使用者於審核佇列駁回");
      await refreshProject(currentProjectId, true);
      pushToast("info", `已駁回任務 ${jobId}（未扣款）`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4"
      onClick={() => setApprovalModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="chamfer-card gold-border-glow flex max-h-[90dvh] w-full max-w-2xl flex-col border border-gold-border bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <ShieldAlert className="h-4 w-4 text-gold" />
            <span>{t("扣費人工核准閘門", "Human Cost-Approval Gate")}</span>
            <span className="chamfer-sm border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech text-[11px] text-gold">
              {t("待審核", "Pending")} {pendingApprovals.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setApprovalModalOpen(false)}
            className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {pendingApprovals.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-400">
              {t(
                "目前沒有待核准的外部 Agent 生成請求。",
                "No pending paid generation requests from your AI agents."
              )}
            </div>
          ) : (
            pendingApprovals.map((job) => (
              <div
                key={job.jobId}
                className="chamfer-card border border-stroke bg-panel p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-bold text-ink">
                      節點：{job.nodeId}（{job.modelId}）
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      發起者：<span className="font-mono-tech text-gold">{job.requestedBy}</span> · 模式：
                      <span className="uppercase font-mono-tech text-zinc-200">
                        {job.providerMode}
                      </span>{" "}
                      · Job：<span className="font-mono-tech">{job.jobId}</span>
                    </div>
                  </div>
                  <div className="chamfer-sm border border-gold-border bg-gold/10 px-3 py-1.5 text-right">
                    <div className="text-[10px] text-zinc-300">
                      {job.provider === "renoise" ? "預估消耗（Renoise）" : "預估費用（Venice）"}
                    </div>
                    <div className="font-mono-tech text-sm font-bold text-gold">
                      {job.provider === "renoise" && typeof job.estimatedCredits === "number"
                        ? `${job.estimatedCredits} 積分`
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
                  <div className="text-[10px] text-zinc-500">原樣提示詞與解析參數：</div>
                  <div className="max-h-28 overflow-y-auto whitespace-pre-wrap text-[11px] text-zinc-200">
                    {job.quoteSnapshot.resolvedPrompt || "（無提示詞）"}
                  </div>
                  <pre className="mt-1 overflow-x-auto font-mono-tech text-[10px] text-zinc-400">
                    {JSON.stringify(job.quoteSnapshot.resolvedParams, null, 2)}
                  </pre>
                </div>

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
                    onClick={() => void handleApprove(job.jobId)}
                    className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t("核准並立即執行", "Approve & Run")}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
