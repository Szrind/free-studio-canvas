import React from "react";
import type { CompiledClipPrompt } from "@studio/shared";
import { Layers, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { api } from "../../api";
import { formatDefaultEpisodeName, useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";

interface CanvasExportDialogProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  ideaId: string;
  clips: CompiledClipPrompt[];
  onExported?: () => void;
}

export function CanvasExportDialog({
  open,
  onClose,
  projectId,
  ideaId,
  clips,
  onExported,
}: CanvasExportDialogProps) {
  const { canvasSyncClips, refreshCanvasSyncStatus } = useIdeaStore();
  const {
    episodes,
    currentEpisodeId,
    selectEpisode,
    refreshProject,
    pushToast,
  } = useStudioStore();
  const { t, isEn } = useI18n();

  const [targetEpisodeId, setTargetEpisodeId] = React.useState(currentEpisodeId);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setTargetEpisodeId(currentEpisodeId);
  }, [open, currentEpisodeId]);

  React.useEffect(() => {
    if (!open) return;
    void refreshCanvasSyncStatus(projectId, ideaId, targetEpisodeId);
  }, [open, projectId, ideaId, targetEpisodeId, refreshCanvasSyncStatus]);

  // 預設只勾選「尚未展開」或「畫布有舊版」且無 Hard Blocker 的段落，防重複展開垃圾節點！
  React.useEffect(() => {
    if (!open) return;
    const syncMap = new Map(canvasSyncClips.map((c) => [c.clipId, c]));
    const next = new Set<string>();
    for (const c of clips) {
      if (c.hardBlockers.length > 0) continue;
      const st = syncMap.get(c.clipId)?.syncState ?? "not_exported";
      if (st !== "up_to_date") {
        next.add(c.clipId);
      }
    }
    setSelectedIds(next);
  }, [open, clips, canvasSyncClips]);

  if (!open) return null;

  const syncMap = new Map(canvasSyncClips.map((c) => [c.clipId, c]));

  const toggle = (clipId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(clipId)) next.delete(clipId);
      else next.add(clipId);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      // 取得目標集數最新 revision，防止切換到別的集數展開時發生樂觀鎖誤判
      const targetCanvas = await api.getCanvas(projectId, targetEpisodeId);
      const res = await api.exportIdeaPromptsToCanvas(projectId, ideaId, {
        expectedRevision: targetCanvas.revision,
        episodeId: targetEpisodeId,
        clipIds: Array.from(selectedIds),
        updatedBy: "idea-evolution-ui",
      });
      if (targetEpisodeId !== currentEpisodeId) {
        await selectEpisode(targetEpisodeId);
      } else {
        await refreshProject(projectId, true, targetEpisodeId);
      }
      await refreshCanvasSyncStatus(projectId, ideaId, targetEpisodeId);
      const targetEpName =
        formatDefaultEpisodeName(
          episodes.find((e) => e.episodeId === targetEpisodeId)?.name,
          isEn
        ) || targetEpisodeId;
      pushToast(
        "success",
        t(
          `已零扣費展開 ${res.exportedClipIds.length} 段至【${targetEpName}】（${res.createdNodeIds.length} 個節點，預設 480p 試水鎖）！`,
          `Expanded ${res.exportedClipIds.length} clip${res.exportedClipIds.length > 1 ? "s" : ""} to [${targetEpName}] at 0 cost (${res.createdNodeIds.length} nodes, 480p draft lock)!`
        )
      );
      onClose();
      onExported?.();
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3">
      <div className="flex max-h-[85dvh] w-full max-w-xl flex-col chamfer-card border border-gold-border bg-surface shadow-2xl gold-border-glow">
        <div className="flex items-center justify-between border-b border-stroke px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-gold-light">
            <Layers className="h-4 w-4 text-gold" />
            {t(
              "展開至無限畫布節點鏈（單向快照 · 零自動扣費）",
              "Expand to Canvas Node Chain (One-way Snapshot · Zero Auto-Spend)"
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="chamfer-sm border border-stroke bg-panel p-1 text-zinc-400 hover:border-signal hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-gold-border bg-gold/10 px-3 py-2">
            <span className="font-semibold text-gold">
              {t("目標集數畫布：", "Target Episode Canvas:")}
            </span>
            <select
              value={targetEpisodeId}
              onChange={(e) => setTargetEpisodeId(e.target.value)}
              className="flex-1 min-w-[160px] rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
            >
              {episodes.map((ep) => (
                <option key={ep.episodeId} value={ep.episodeId}>
                  {formatDefaultEpisodeName(ep.name, isEn)}
                  {t(`（目前 ${ep.nodeCount ?? 0} 節點）`, ` (${ep.nodeCount ?? 0} nodes)`)}
                </option>
              ))}
            </select>
          </div>

          <p className="text-zinc-400 leading-relaxed">
            {isEn ? (
              <>
                Each clip expands into{" "}
                <code className="font-mono-tech text-gold">
                  AssetNode → PromptNode (100% locked verbatim) → VideoGenNode (480p default) → ResultNode
                </code>
                , automatically matching existing{" "}
                <code className="font-mono-tech text-zinc-200">@material</code> assets and{" "}
                <strong className="text-ink">never auto-spending credits</strong>. Clips already up
                to date on canvas are unchecked by default.
              </>
            ) : (
              <>
                每條 Clip 會展開為{" "}
                <code className="font-mono-tech text-gold">
                  AssetNode → PromptNode（100% 原樣鎖定）→ VideoGenNode（480p 預設）→ ResultNode
                </code>
                ，自動對齊畫布既有 <code className="font-mono-tech text-zinc-200">@material</code>{" "}
                資產且<strong className="text-ink">絕不自動扣款生片</strong>
                。畫布上已是最新版的段落預設不重勾。
              </>
            )}
          </p>

          {clips.map((c) => {
            const st = syncMap.get(c.clipId);
            const hasBlocker = c.hardBlockers.length > 0;
            const syncState = st?.syncState ?? "not_exported";
            return (
              <label
                key={c.clipId}
                className={`flex items-start justify-between gap-2 chamfer-sm border p-3 transition-colors ${
                  hasBlocker
                    ? "border-signal bg-signal/10 opacity-80"
                    : selectedIds.has(c.clipId)
                    ? "border-gold bg-gold/10 cursor-pointer"
                    : "border-stroke bg-panel cursor-pointer hover:border-gold-border"
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    disabled={hasBlocker}
                    checked={selectedIds.has(c.clipId)}
                    onChange={() => toggle(c.clipId)}
                    className="mt-0.5 accent-gold"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-ink">
                      <span className="font-mono-tech text-gold">{c.clipId}</span> · {c.title}
                      {t("（", " (")}
                      <span className="font-mono-tech">
                        {c.durationSec}s · {c.platform}/{c.engine}
                      </span>
                      {t("）", ")")}
                    </div>
                    <div className="font-mono-tech text-[10px] text-zinc-400">
                      {t(
                        `Preset: ${c.presetId} · 綁定資產: ${c.canvasBindings.length}`,
                        `Preset: ${c.presetId} · Bound assets: ${c.canvasBindings.length}`
                      )}
                    </div>
                    {hasBlocker && (
                      <div className="text-[11px] text-signal-bright">
                        {t("硬阻擋：", "Hard blocker: ")}
                        {c.hardBlockers[0].message}
                      </div>
                    )}
                  </div>
                </div>

                <span
                  className={`shrink-0 chamfer-sm border px-2 py-0.5 font-mono-tech text-[10px] font-semibold ${
                    syncState === "up_to_date"
                      ? "border-gold-border bg-gold/15 text-gold"
                      : syncState === "outdated_on_canvas"
                      ? "border-gold bg-gold text-obsidian"
                      : "border-stroke bg-panel-high text-zinc-200"
                  }`}
                >
                  {syncState === "up_to_date"
                    ? t(`最新 v${st?.currentPromptVersion}`, `Latest v${st?.currentPromptVersion}`)
                    : syncState === "outdated_on_canvas"
                    ? t(
                        `舊版 v${st?.exportedPromptVersion} → 展開新版`,
                        `Outdated v${st?.exportedPromptVersion} → Update`
                      )
                    : t("尚未展開", "Not expanded")}
                </span>
              </label>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-stroke px-4 py-3 text-xs">
          <button
            type="button"
            onClick={() => void refreshCanvasSyncStatus(projectId, ideaId, targetEpisodeId)}
            className="inline-flex items-center gap-1 text-zinc-400 hover:text-gold transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("重新比對畫布", "Re-check Canvas")}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="chamfer-sm border border-stroke bg-obsidian px-3 py-2 text-zinc-300 hover:text-ink"
            >
              {t("取消", "Cancel")}
            </button>
            <button
              type="button"
              disabled={busy || selectedIds.size === 0}
              onClick={() => void handleConfirm()}
              className="inline-flex items-center gap-1.5 chamfer-sm bg-gold px-4 py-2 font-bold text-obsidian hover:bg-gold-light gold-border-glow disabled:opacity-40 transition-colors"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {t(
                `確認展開 ${selectedIds.size} 段至畫布`,
                `Expand ${selectedIds.size} Clip${selectedIds.size > 1 ? "s" : ""} to Canvas`
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
