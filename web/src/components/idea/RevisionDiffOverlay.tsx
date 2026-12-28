import React from "react";
import type {
  RevisionPatchOp,
  RevisionProposal,
  StoryboardPayload,
  StoryboardShot,
} from "@studio/shared";
import {
  AlertOctagon,
  Check,
  CheckCircle2,
  LockOpen,
  PlusCircle,
  Trash2,
  X,
  Edit3,
  AlertTriangle,
} from "lucide-react";
import { api, ApiError } from "../../api";
import { useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { computeInlineDiff } from "./simpleDiff";

interface RevisionDiffOverlayProps {
  projectId: string;
  ideaId: string;
  ideaRevision: number;
  storyboard: StoryboardPayload;
  proposal: RevisionProposal;
  onUnlockShot: (shotId: string, shotNumber: string) => Promise<void>;
}

const DIFF_FIELDS: Array<{ key: keyof StoryboardShot; label: string; labelEn: string }> = [
  { key: "durationSec", label: "秒數", labelEn: "Duration" },
  { key: "shotSize", label: "景別", labelEn: "Shot Size" },
  { key: "cameraMoveSummary", label: "運鏡", labelEn: "Camera Move" },
  { key: "openingFrame", label: "首幀", labelEn: "Opening Frame" },
  { key: "mainAction", label: "主體動作", labelEn: "Main Action" },
  { key: "endState", label: "終態", labelEn: "End State" },
  { key: "soundHint", label: "聲景", labelEn: "Sound" },
  { key: "transitionNote", label: "轉場", labelEn: "Transition" },
];

export function RevisionDiffOverlay({
  projectId,
  ideaId,
  ideaRevision,
  storyboard,
  proposal,
  onUnlockShot,
}: RevisionDiffOverlayProps) {
  const { refreshCurrentBundle, clearIdeaComments } = useIdeaStore();
  const pushToast = useStudioStore((s) => s.pushToast);
  const { t, isEn } = useI18n();

  const [selectedTargets, setSelectedTargets] = React.useState<Set<number>>(
    () => new Set(proposal.targetPatches.map((_, idx) => idx))
  );
  const [selectedAdjacent, setSelectedAdjacent] = React.useState<Set<number>>(
    () => new Set()
  );
  const [conflictingShotIds, setConflictingShotIds] = React.useState<string[]>([]);
  const [forceOverwriteIds, setForceOverwriteIds] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  const shotMap = React.useMemo(
    () => new Map(storyboard.shots.map((s) => [s.shotId, s])),
    [storyboard.shots]
  );

  // 主動預檢是否有 3-Way 衝突（等待期間手動改寫過同一顆鏡）
  const liveConflictSet = React.useMemo(() => {
    const s = new Set<string>(conflictingShotIds);
    for (const [sid, baseVer] of Object.entries(proposal.baseShotVersions)) {
      const cur = shotMap.get(sid);
      if (cur && cur.shotVersion !== baseVer) {
        s.add(sid);
      }
    }
    return s;
  }, [conflictingShotIds, proposal.baseShotVersions, shotMap]);

  // 預設取消勾選有 3-Way 衝突的目標鏡，防止誤覆蓋手動改寫
  React.useEffect(() => {
    if (liveConflictSet.size === 0) return;
    setSelectedTargets((prev) => {
      const next = new Set(prev);
      proposal.targetPatches.forEach((op, idx) => {
        if ((op.op === "update" || op.op === "delete") && liveConflictSet.has(op.shotId)) {
          next.delete(idx);
        }
      });
      return next;
    });
  }, [proposal.proposalId, liveConflictSet.size]);

  const toggleIndex = (
    setter: React.Dispatch<React.SetStateAction<Set<number>>>,
    idx: number
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleApply = async () => {
    setBusy(true);
    try {
      await api.applyIdeaProposal(projectId, ideaId, proposal.proposalId, {
        expectedIdeaRevision: ideaRevision,
        acceptedTargetIndices: Array.from(selectedTargets),
        acceptedAdjacentIndices: Array.from(selectedAdjacent),
        forceOverwriteShotIds: Array.from(forceOverwriteIds),
      });
      clearIdeaComments(ideaId);
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          "已採納勾選的分鏡修訂並建立新版本！",
          "Applied selected storyboard revisions and saved a new version!"
        )
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "SHOT_MERGE_CONFLICT") {
        const ids = (err.details?.conflictingShotIds as string[] | undefined) ?? [];
        setConflictingShotIds(ids);
        pushToast(
          "warn",
          t(
            "偵測到 3-Way 衝突（等待期間您手動改過該鏡），請勾選「確認覆蓋手動版」或取消勾選該鏡。",
            "3-way conflict detected (you manually edited this shot while waiting). Confirm overwrite or uncheck it."
          )
        );
      } else {
        pushToast("error", err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    setBusy(true);
    try {
      await api.rejectIdeaProposal(projectId, ideaId, proposal.proposalId);
      await refreshCurrentBundle(projectId);
      pushToast(
        "info",
        t(
          "已退回修訂提案（現行分鏡保持不變）",
          "Revision proposal rejected (current storyboard unchanged)"
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const renderOpCard = (
    op: RevisionPatchOp,
    idx: number,
    checked: boolean,
    onToggle: () => void,
    tone: "gold" | "neutral"
  ) => {
    const borderCls =
      tone === "gold"
        ? "border-gold-border bg-gold/5"
        : "border-stroke bg-panel-high/70";

    if (op.op === "insert_after") {
      const afterShot = op.afterShotId ? shotMap.get(op.afterShotId) : null;
      const ns = op.newShot;
      return (
        <div
          key={`ins_${idx}`}
          className={`chamfer-sm border p-3 space-y-2 text-xs ${borderCls}`}
        >
          <div className="flex items-start justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer font-semibold text-gold">
              <input
                type="checkbox"
                checked={checked}
                onChange={onToggle}
                className="accent-gold"
              />
              <PlusCircle className="h-4 w-4 shrink-0" />
              <span>
                {t("新增鏡次（插入於 ", "Insert new shot after ")}
                <span className="font-mono-tech">
                  {afterShot
                    ? afterShot.shotNumber
                    : t(`${op.clipId} 末尾`, `end of ${op.clipId}`)}
                </span>
                {t(" 之後）", "")}
              </span>
            </label>
            <span className="border border-gold-border bg-gold/15 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold">
              INSERT_AFTER
            </span>
          </div>
          {op.reason && (
            <div className="text-[11px] text-zinc-400">
              {t("原因：", "Reason: ")}
              {op.reason}
            </div>
          )}
          <div className="rounded-sm border border-stroke bg-obsidian p-2.5 space-y-1 text-[11px] text-gold-light">
            <div>
              {t("景別／秒數：", "Size / Duration: ")}
              {String(ns.shotSize || t("中景", "Medium Shot"))} ·{" "}
              <span className="font-mono-tech">{String(ns.durationSec || 3)}s</span> ·{" "}
              {String(ns.cameraMoveSummary || ns.cameraMove || "")}
            </div>
            <div>
              {t("首幀：", "Opening Frame: ")}
              {String(ns.openingFrame || "")}
            </div>
            <div>
              {t("動作：", "Action: ")}
              {String(ns.mainAction || "")}
            </div>
            <div>
              {t("終態：", "End State: ")}
              {String(ns.endState || "")}
            </div>
          </div>
        </div>
      );
    }

    const cur = shotMap.get(op.shotId);
    const isConflict = liveConflictSet.has(op.shotId);

    if (op.op === "delete") {
      return (
        <div
          key={`del_${idx}`}
          className="chamfer-sm border border-signal bg-signal/15 p-3 space-y-2 text-xs signal-border-glow"
        >
          <div className="flex items-start justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer font-semibold text-ink">
              <input
                type="checkbox"
                checked={checked}
                onChange={onToggle}
                className="accent-signal"
              />
              <Trash2 className="h-4 w-4 shrink-0 text-signal-bright" />
              <span className="line-through">
                {t("刪除 ", "Delete ")}
                <span className="font-mono-tech">{cur?.shotNumber || op.shotId}</span>
                {t("（", " (")}
                {cur?.shotSize} · <span className="font-mono-tech">{cur?.durationSec}s</span>
                {t("）", ")")}
              </span>
            </label>
            <span className="bg-signal px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-white">
              DELETE
            </span>
          </div>
          {op.reason && (
            <div className="text-[11px] text-zinc-200">
              {t("原因：", "Reason: ")}
              {op.reason}
            </div>
          )}
          {isConflict && (
            <label className="flex items-center gap-2 rounded-sm bg-obsidian border border-signal px-2.5 py-1.5 text-[11px] text-ink">
              <input
                type="checkbox"
                checked={forceOverwriteIds.has(op.shotId)}
                onChange={() =>
                  setForceOverwriteIds((prev) => {
                    const n = new Set(prev);
                    if (n.has(op.shotId)) n.delete(op.shotId);
                    else n.add(op.shotId);
                    return n;
                  })
                }
                className="accent-signal"
              />
              {t(
                "3-Way 衝突：等待期間您手動修改過此鏡，確認仍要刪除？",
                "3-way conflict: you manually edited this shot while waiting. Confirm delete?"
              )}
            </label>
          )}
        </div>
      );
    }

    // op === "update"
    return (
      <div
        key={`upd_${idx}`}
        className={`chamfer-sm border p-3 space-y-2 text-xs ${
          isConflict ? "border-signal bg-signal/15 signal-border-glow" : borderCls
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer font-semibold text-ink">
            <input
              type="checkbox"
              checked={checked}
              onChange={onToggle}
              className="accent-gold"
            />
            <Edit3 className="h-3.5 w-3.5 text-gold shrink-0" />
            <span className="font-mono-tech">
              {cur?.shotNumber || op.shotId}
              {t(`（${cur?.clipId}）`, ` (${cur?.clipId})`)}
            </span>
          </label>
          {op.reason && <span className="text-[11px] text-zinc-400">{op.reason}</span>}
        </div>

        {isConflict && (
          <div className="rounded-sm border border-signal bg-obsidian p-2 space-y-1.5 text-[11px] text-ink">
            <div className="flex items-center gap-1.5 font-semibold text-signal-bright">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t(
                `3-Way 合併衝突：您在等待 AI 期間手動改過 ${cur?.shotNumber}（預設已取消勾選）`,
                `3-way merge conflict: you edited ${cur?.shotNumber} while AI was running (unchecked by default)`
              )}
            </div>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-200">
              <input
                type="checkbox"
                checked={forceOverwriteIds.has(op.shotId)}
                onChange={() =>
                  setForceOverwriteIds((prev) => {
                    const n = new Set(prev);
                    if (n.has(op.shotId)) n.delete(op.shotId);
                    else n.add(op.shotId);
                    return n;
                  })
                }
                className="accent-signal"
              />
              {t(
                "確認以 AI 提案覆蓋我剛剛的手動修改",
                "Confirm overwriting my manual edits with this AI proposal"
              )}
            </label>
          </div>
        )}

        <div className="space-y-1.5 rounded-sm border border-stroke bg-obsidian p-2.5 text-[11px]">
          {DIFF_FIELDS.map(({ key, label, labelEn }) => {
            const incoming = op.patch[key];
            if (incoming === undefined) return null;
            const oldStr = cur ? String(cur[key] ?? "") : "";
            const newStr = String(incoming ?? "");
            if (oldStr === newStr) return null;
            const segs = computeInlineDiff(oldStr, newStr);
            return (
              <div key={key} className="space-y-0.5">
                <div className="text-[10px] font-semibold text-zinc-400">
                  {isEn ? labelEn : label}
                </div>
                <div className="leading-relaxed break-words">
                  {segs.map((seg, si) => (
                    <span
                      key={si}
                      className={
                        seg.type === "removed"
                          ? "bg-signal/25 text-signal-bright line-through px-0.5"
                          : seg.type === "added"
                          ? "bg-gold/25 text-gold-light px-0.5"
                          : "text-zinc-300"
                      }
                    >
                      {seg.text}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
          {Array.isArray(op.patch.dialogue) && (
            <div className="space-y-0.5">
              <div className="text-[10px] font-semibold text-zinc-400">
                {t("對白更新", "Dialogue Update")}
              </div>
              <pre className="overflow-x-auto font-mono-tech text-[10px] text-gold-light">
                {JSON.stringify(op.patch.dialogue, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="chamfer-card border-2 border-gold bg-surface p-3.5 sm:p-4 space-y-3 shadow-2xl gold-border-glow">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke pb-2.5">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-gold-light">
            <CheckCircle2 className="h-4 w-4 text-gold" />
            {t("待驗收修訂提案（由 ", "Pending Revision Proposal (by ")}
            <span className="font-mono-tech text-gold">
              {proposal.engine.toUpperCase()} · {proposal.modelUsed}
            </span>
            {t(" 擬定）", ")")}
          </div>
          <div className="text-[11px] text-zinc-400">
            {t(
              "尚未覆蓋現行分鏡；請逐項勾選採納或整包退回。",
              "Current storyboard is untouched; check items to apply or reject all."
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleReject()}
            className="inline-flex items-center gap-1 chamfer-sm border border-signal bg-signal/15 px-3 py-1.5 text-xs font-semibold text-signal-bright hover:bg-signal hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
            {t("全部退回", "Reject All")}
          </button>
          <button
            type="button"
            disabled={busy || selectedTargets.size + selectedAdjacent.size === 0}
            onClick={() => void handleApply()}
            className="inline-flex items-center gap-1 chamfer-sm bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
          >
            <Check className="h-3.5 w-3.5" />
            {t(
              `採納勾選 (${selectedTargets.size + selectedAdjacent.size}) 建立新版`,
              `Apply Selected (${selectedTargets.size + selectedAdjacent.size})`
            )}
          </button>
        </div>
      </div>

      {/* 3 行修訂對帳單 */}
      {proposal.revisionAudit3Lines.length > 0 && (
        <div className="chamfer-sm border border-gold-border bg-gold/10 p-2.5 space-y-1 text-xs text-gold-light">
          <div className="font-mono-tech text-[10px] font-semibold uppercase tracking-wider text-gold">
            {t("3 行《修訂對帳單》", "3-Line Revision Audit")}
          </div>
          {proposal.revisionAudit3Lines.map((line, i) => (
            <div key={i} className="leading-snug">
              • {line}
            </div>
          ))}
        </div>
      )}

      {/* 訊號紅：鎖定鏡衝突攔截區 */}
      {proposal.continuityConflictAlerts.length > 0 && (
        <div className="chamfer-sm border border-signal bg-signal/15 p-3 space-y-2 text-xs signal-border-glow">
          <div className="flex items-center gap-1.5 font-semibold text-signal-bright">
            <AlertOctagon className="h-4 w-4" />
            {t(
              `已鎖定鏡次保護攔截（${proposal.continuityConflictAlerts.length}）`,
              `Locked Shot Protection Alerts (${proposal.continuityConflictAlerts.length})`
            )}
          </div>
          {proposal.continuityConflictAlerts.map((alert, i) => (
            <div
              key={i}
              className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-stroke bg-obsidian/90 p-2 text-[11px] text-ink"
            >
              <span>
                <strong className="font-mono-tech text-signal-bright">{alert.shotNumber}</strong>
                {t("：", ": ")}
                {alert.message}
              </span>
              <button
                type="button"
                onClick={() => void onUnlockShot(alert.shotId, alert.shotNumber)}
                className="inline-flex items-center gap-1 chamfer-sm border border-gold-border bg-gold/15 px-2 py-1 text-[10px] font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
              >
                <LockOpen className="h-3 w-3" />
                {t("解鎖此鏡", "Unlock Shot")}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 香檳金：目標修訂區 */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-gold">
          {t("目標鏡修訂（", "Target Shot Revisions (")}
          <span className="font-mono-tech">{proposal.targetPatches.length}</span>
          {t("）", ")")}
        </div>
        {proposal.targetPatches.length === 0 ? (
          <div className="text-xs text-zinc-500">
            {t("無目標鏡變更項目。", "No target shot changes.")}
          </div>
        ) : (
          proposal.targetPatches.map((op, idx) =>
            renderOpCard(
              op,
              idx,
              selectedTargets.has(idx),
              () => toggleIndex(setSelectedTargets, idx),
              "gold"
            )
          )
        )}
      </div>

      {/* 中性白灰：相鄰鏡連續性連動建議 */}
      {proposal.proposedAdjacentPatches.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-zinc-200">
            {t(
              "相鄰鏡連續性連動建議（預設不勾選，請按需勾選：",
              "Adjacent Continuity Suggestions (unchecked by default: "
            )}
            <span className="font-mono-tech text-gold">
              {proposal.proposedAdjacentPatches.length}
            </span>
            {t("）", ")")}
          </div>
          {proposal.proposedAdjacentPatches.map((op, idx) =>
            renderOpCard(
              op,
              idx,
              selectedAdjacent.has(idx),
              () => toggleIndex(setSelectedAdjacent, idx),
              "neutral"
            )
          )}
        </div>
      )}
    </div>
  );
}
