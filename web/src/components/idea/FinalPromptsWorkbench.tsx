import React from "react";
import type { AgentEngineId, CompiledClipPrompt, IdeaPlatform } from "@studio/shared";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Edit3,
  Layers,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { api, ApiError } from "../../api";
import { useI18n } from "../../i18n";
import { useIdeaStore } from "../../ideaStore";
import { useStudioStore } from "../../store";
import { AgentDispatchDock } from "./AgentDispatchDock";
import { CanvasExportDialog } from "./CanvasExportDialog";

interface FinalPromptsWorkbenchProps {
  projectId: string;
  onExportedToCanvas?: () => void;
}

export function FinalPromptsWorkbench({
  projectId,
  onExportedToCanvas,
}: FinalPromptsWorkbenchProps) {
  const {
    bundle,
    selectedEngine,
    selectedModelByEngine,
    selectedProfileByEngine,
    refreshCurrentBundle,
    trackRun,
  } = useIdeaStore();
  const pushToast = useStudioStore((s) => s.pushToast);
  const { t, isEn } = useI18n();

  const meta = bundle?.meta;
  const ideaId = meta?.ideaId || "";
  const sbVer = bundle?.stages.storyboard;
  const promptsVer = bundle?.stages.prompts;

  const [platformOverride, setPlatformOverride] = React.useState<"auto" | IdeaPlatform>("auto");
  const [editingClipId, setEditingClipId] = React.useState<string | null>(null);
  const [editText, setEditText] = React.useState("");
  const [exportOpen, setExportOpen] = React.useState(false);
  const [busyClipId, setBusyClipId] = React.useState<string | null>(null);

  if (!meta) return null;

  const clips = promptsVer?.data.clips ?? [];
  const isStale =
    Boolean(promptsVer) &&
    Boolean(meta.currentVersions.storyboard) &&
    Boolean(meta.derivedFromVersions.prompts) &&
    (meta.currentVersions.storyboard ?? 0) > (meta.derivedFromVersions.prompts ?? 0);

  const handleDispatch = async (engine: AgentEngineId, model: string, profile: string) => {
    try {
      const res = await api.submitIdeaRun(projectId, ideaId, {
        stage: "prompts",
        kind: "compile_prompts",
        engine,
        model,
        profile,
        targetPlatformOverride: platformOverride,
      });
      trackRun(res.run);
      pushToast(
        "info",
        t(
          `已派給 ${engine.toUpperCase()} 按 Clip 逐條獨立編譯完整提示詞（物理零雙重載入）！`,
          `Dispatched to ${engine.toUpperCase()} to compile final prompts per clip (zero double-loading)!`
        )
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "RUN_IN_PROGRESS") {
        const activeId = String(err.details?.activeRunId || "");
        if (activeId) {
          const existing = await api.getIdeaRun(projectId, ideaId, activeId);
          trackRun(existing.run);
          pushToast(
            "info",
            t(
              "已自動接管進行中的提示詞編譯進度！",
              "Re-attached to the in-progress prompt compilation run!"
            )
          );
          return;
        }
      }
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleRetrySingleClip = async (clipId: string) => {
    setBusyClipId(clipId);
    try {
      const res = await api.submitIdeaRun(projectId, ideaId, {
        stage: "prompts",
        kind: "compile_prompts",
        engine: selectedEngine,
        model: selectedModelByEngine[selectedEngine],
        profile: selectedProfileByEngine[selectedEngine],
        clipIds: [clipId],
        targetPlatformOverride: platformOverride,
      });
      trackRun(res.run);
      pushToast(
        "info",
        t(
          `已派給 ${selectedEngine.toUpperCase()} 單段重編 ${clipId}（保留其餘已成功段）`,
          `Dispatched ${selectedEngine.toUpperCase()} to recompile ${clipId} (keeping other clips intact)`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyClipId(null);
    }
  };

  const handleRebind = async (clip: CompiledClipPrompt, targetPlatform: IdeaPlatform) => {
    setBusyClipId(clip.clipId);
    try {
      await api.rebindClipPrompt(projectId, ideaId, {
        expectedIdeaRevision: meta.revision,
        clipId: clip.clipId,
        targetPlatform,
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `0-Token 重綁成功！已切換 ${clip.clipId} 至 ${targetPlatform} 並保留舊版歷史。`,
          `0-token rebind succeeded! Switched ${clip.clipId} to ${targetPlatform} (previous version preserved).`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyClipId(null);
    }
  };

  const handleOverrideSoftWarnings = async (clip: CompiledClipPrompt) => {
    setBusyClipId(clip.clipId);
    try {
      await api.overridePromptWarnings(projectId, ideaId, {
        expectedIdeaRevision: meta.revision,
        clipId: clip.clipId,
        warningCodes: clip.softWarnings.map((w) => w.code),
        note: t(
          "導演審核確認符合劇情設計，放行。",
          "Director reviewed and approved to proceed."
        ),
      });
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已記錄導演覆核放行（${clip.clipId}）`,
          `Director override approved (${clip.clipId})`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyClipId(null);
    }
  };

  const handleSaveManualPrompt = async (clipId: string) => {
    setBusyClipId(clipId);
    try {
      await api.patchIdeaStage(projectId, ideaId, "prompts", {
        expectedIdeaRevision: meta.revision,
        promptEdit: { clipId, compiledPrompt: editText },
      });
      setEditingClipId(null);
      await refreshCurrentBundle(projectId);
      pushToast(
        "success",
        t(
          `已儲存 ${clipId} 手動微調並即時重跑靜態預檢！`,
          `Saved manual edits for ${clipId} and re-ran static preflight!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyClipId(null);
    }
  };

  const handleCopyAll = () => {
    const bundleText = clips
      .map(
        (c) =>
          `=== ${c.clipId}${t("｜", " | ")}${c.title} (${c.durationSec}s · ${c.platform}/${c.engine} · ${c.presetId}) ===\n${c.compiledPrompt}`
      )
      .join("\n\n");
    void navigator.clipboard.writeText(bundleText);
    pushToast(
      "success",
      t(
        `已複製全部 ${clips.length} 段原樣提示詞交接包！`,
        `Copied all ${clips.length} verbatim prompt${clips.length > 1 ? "s" : ""} to clipboard!`
      )
    );
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-obsidian">
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
        {!sbVer && (
          <div className="chamfer-sm border border-gold-border bg-gold/10 p-4 text-xs text-gold-light">
            {t(
              "請先在「03 劇本轉分鏡」完成分鏡確認，再回來點擊下方「完整提示詞」。",
              'Complete storyboard approval in "03 Script → Board" first, then click "Compile Prompts" below.'
            )}
          </div>
        )}

        {isStale && (
          <div className="chamfer-sm border border-gold-border bg-gold/10 px-3 py-2 text-xs text-gold-light">
            {t("上游分鏡已更新至 ", "Upstream storyboard updated to ")}
            <strong className="font-mono-tech text-gold">v{meta.currentVersions.storyboard}</strong>
            {t("（目前提示詞源自 ", " (current prompts derived from ")}
            <span className="font-mono-tech">v{meta.derivedFromVersions.prompts}</span>
            {t(
              "），建議點擊下方重新編譯（舊版自動留存歷史）。",
              "). Recompile below when ready (previous versions are preserved)."
            )}
          </div>
        )}

        {/* 頂部控管列：平台覆寫 + 三大零扣費出口 */}
        <div className="flex flex-wrap items-center justify-between gap-2 chamfer-sm border border-stroke bg-panel px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-zinc-400">
              {t("目標平台標籤：", "Target platform tags: ")}
            </span>
            <select
              value={platformOverride}
              onChange={(e) => setPlatformOverride(e.target.value as "auto" | IdeaPlatform)}
              className="rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
            >
              <option value="auto">
                {t("依各 Clip 分鏡推薦（預設）", "Use per-clip recommendation (default)")}
              </option>
              <option value="renoise">
                {t("統一 Renoise（@material:<ID>）", "Force Renoise (@material:<ID>)")}
              </option>
              <option value="venice">
                {t("統一 Venice（图1 / @圖片1）", "Force Venice (Wan/Seedance ref tags)")}
              </option>
            </select>
            {promptsVer && (
              <span className="border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech text-[11px] text-gold">
                {t(
                  `提示詞 v${promptsVer.version} · ${clips.length} 段`,
                  `Prompts v${promptsVer.version} · ${clips.length} clip${clips.length > 1 ? "s" : ""}`
                )}
              </span>
            )}
          </div>

          {clips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyAll}
                className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-zinc-200 hover:border-gold-border hover:text-ink transition-colors"
              >
                <Copy className="h-3.5 w-3.5" />
                {t("複製整份交接包", "Copy Full Bundle")}
              </button>
              <button
                type="button"
                onClick={() => setExportOpen(true)}
                className="inline-flex items-center gap-1.5 chamfer-sm bg-gold px-3.5 py-1.5 font-bold text-obsidian hover:bg-gold-light gold-border-glow transition-colors"
              >
                <Layers className="h-3.5 w-3.5" />
                {t("一鍵展開至畫布（零扣費）", "Expand to Canvas (0 Cost)")}
              </button>
            </div>
          )}
        </div>

        {/* 逐 Clip 原味鎖定卡片 */}
        {clips.length === 0 ? (
          <div className="chamfer-card border border-dashed border-stroke py-12 text-center text-xs text-zinc-500">
            {isEn ? (
              <>
                Once your storyboard looks good, pick an{" "}
                <strong className="text-gold">AI Director LLM</strong> below and click
                &ldquo;Compile Prompts&rdquo;.
              </>
            ) : (
              <>
                確認分鏡無誤後，在下方選擇 <strong className="text-gold">AI 編導引擎</strong>{" "}
                點擊「完整提示詞」。
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {clips.map((clip) => {
              const overriddenSet = new Set(clip.overriddenWarnings.map((o) => o.code));
              const activeSoftWarnings = clip.softWarnings.filter(
                (w) => !overriddenSet.has(w.code)
              );
              const isEditing = editingClipId === clip.clipId;
              const isBusy = busyClipId === clip.clipId;
              const altPlatform: IdeaPlatform =
                clip.platform === "renoise" ? "venice" : "renoise";

              return (
                <div
                  key={clip.clipId}
                  className={`chamfer-card border p-3.5 space-y-2.5 text-xs ${
                    clip.hardBlockers.length > 0
                      ? "border-signal bg-signal/5 signal-border-glow"
                      : "border-stroke bg-panel"
                  }`}
                >
                  {/* 卡片頂部資訊與操作 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="border border-gold-border bg-gold/15 px-2 py-0.5 font-mono-tech font-bold text-gold">
                        {clip.clipId}
                      </span>
                      <span className="font-semibold text-ink">{clip.title}</span>
                      <span className="font-mono-tech text-[11px] text-zinc-400">
                        {clip.durationSec}s · {clip.shotNumbers.join(",")} ·{" "}
                        {t(`${clip.charCount} 字`, `${clip.charCount} chars`)}
                      </span>
                      <span className="bg-obsidian border border-stroke px-1.5 py-0.5 font-mono-tech text-[10px] text-zinc-200">
                        {clip.presetId}
                      </span>
                      {clip.loadedSkills.map((sk) => (
                        <span
                          key={sk.id}
                          title={`SHA: ${sk.sha256Short}`}
                          className="bg-gold/10 border border-gold-border px-1.5 py-0.5 font-mono-tech text-[10px] text-gold"
                        >
                          {sk.versionLabel}
                        </span>
                      ))}
                      <span className="inline-flex items-center gap-1 border border-gold-border/70 bg-panel-high px-1.5 py-0.5 text-[10px] text-ink">
                        <Lock className="h-2.5 w-2.5 text-gold" />
                        {clip.manuallyEdited
                          ? t("手改原味鎖定", "Edited Verbatim Lock")
                          : t("原味鎖定", "Verbatim Lock")}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(clip.compiledPrompt);
                          pushToast(
                            "info",
                            t(
                              `已複製 ${clip.clipId} 原樣提示詞`,
                              `Copied ${clip.clipId} verbatim prompt`
                            )
                          );
                        }}
                        className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-200 hover:border-gold-border hover:text-ink transition-colors"
                      >
                        <Copy className="h-3 w-3" />
                        {t("複製", "Copy")}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || clip.manuallyEdited}
                        title={
                          clip.manuallyEdited
                            ? t(
                                "已手動微調過，禁止 0-Token 重綁覆蓋手改內容",
                                "Manually edited; 0-token rebind is disabled to protect your edits"
                              )
                            : t(
                                `0-Token 確定性重綁素材或切換為 ${altPlatform}`,
                                `0-token deterministic rebind or switch to ${altPlatform}`
                              )
                        }
                        onClick={() => void handleRebind(clip, altPlatform)}
                        className="inline-flex items-center gap-1 chamfer-sm border border-gold-border bg-gold/10 px-2 py-1 text-[11px] font-medium text-gold hover:bg-gold hover:text-obsidian disabled:opacity-35 transition-colors"
                      >
                        <Zap className="h-3 w-3" />
                        {t(`0-Token 切 ${altPlatform}`, `0-Token → ${altPlatform}`)}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRetrySingleClip(clip.clipId)}
                        className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300 hover:border-gold-border hover:text-ink disabled:opacity-40 transition-colors"
                      >
                        <RefreshCw className="h-3 w-3" />
                        {t("單段重試", "Retry Clip")}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) setEditingClipId(null);
                          else {
                            setEditText(clip.compiledPrompt);
                            setEditingClipId(clip.clipId);
                          }
                        }}
                        className="inline-flex items-center gap-1 chamfer-sm border border-stroke bg-obsidian px-2 py-1 text-[11px] text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
                      >
                        <Edit3 className="h-3 w-3" />
                        {t("微調", "Edit")}
                      </button>
                    </div>
                  </div>

                  {/* 訊號紅：Hard Blockers */}
                  {clip.hardBlockers.length > 0 && (
                    <div className="chamfer-sm border border-signal bg-signal/15 p-2.5 space-y-1 text-[11px] text-ink">
                      <div className="flex items-center gap-1.5 font-semibold text-signal-bright">
                        <AlertOctagon className="h-3.5 w-3.5" />
                        {t(
                          "硬阻擋（須先補料、0-Token 重綁或手動修正才可展開畫布）",
                          "Hard Blockers (bind assets, 0-token rebind, or edit before expanding to canvas)"
                        )}
                      </div>
                      {clip.hardBlockers.map((hb, i) => (
                        <div key={i}>
                          • {hb.message}
                          {hb.suggestedFix
                            ? t(`（建議：${hb.suggestedFix}）`, ` (Suggestion: ${hb.suggestedFix})`)
                            : ""}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 香檳金：Soft Warnings + 一鍵導演覆核放行 */}
                  {activeSoftWarnings.length > 0 && (
                    <div className="chamfer-sm border border-gold-border bg-gold/10 p-2.5 space-y-1.5 text-[11px] text-gold-light">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-gold">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {t(
                            `軟提醒（${activeSoftWarnings.length} 項，絕不死鎖）`,
                            `Soft Warnings (${activeSoftWarnings.length}, non-blocking)`
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleOverrideSoftWarnings(clip)}
                          className="inline-flex items-center gap-1 chamfer-sm border border-gold bg-gold/20 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {t("✓ 導演覆核放行", "✓ Director Override")}
                        </button>
                      </div>
                      {activeSoftWarnings.map((sw, i) => (
                        <div key={i}>• {sw.message}</div>
                      ))}
                    </div>
                  )}

                  {clip.hardBlockers.length === 0 && activeSoftWarnings.length === 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] text-ink">
                      <CheckCircle2 className="h-3.5 w-3.5 text-gold" />
                      <span className="text-gold font-semibold">
                        {t("預檢通過", "Preflight Passed")}
                      </span>
                      <span>
                        {t("0-Token 四大硬紀律檢查完成", "0-token 4-discipline checks completed")}
                        {clip.overriddenWarnings.length > 0
                          ? t(
                              `（含 ${clip.overriddenWarnings.length} 項導演覆核放行）`,
                              ` (${clip.overriddenWarnings.length} director override${clip.overriddenWarnings.length > 1 ? "s" : ""})`
                            )
                          : ""}
                      </span>
                    </div>
                  )}

                  {/* 提示詞原味區塊 / 手動微調區 */}
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={8}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full rounded-sm border border-gold bg-obsidian p-3 font-mono-tech text-base sm:text-xs leading-relaxed text-ink focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingClipId(null)}
                          className="chamfer-sm border border-stroke bg-obsidian px-3 py-1.5 text-xs text-zinc-300 hover:text-ink"
                        >
                          {t("取消", "Cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveManualPrompt(clip.clipId)}
                          className="inline-flex items-center gap-1 chamfer-sm bg-gold px-3.5 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light transition-colors"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {t("儲存並重跑靜態預檢", "Save & Re-run Preflight")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-sm border border-stroke bg-obsidian p-3 font-mono-tech text-xs leading-relaxed text-ink select-text">
                      {clip.compiledPrompt}
                    </pre>
                  )}

                  {/* 綁定素材與 Agent 自檢摘要 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <div className="flex flex-wrap items-center gap-1">
                      {clip.canvasBindings.map((b) => (
                        <span
                          key={`${b.assetCode}_${b.bindOrder}`}
                          className="bg-obsidian border border-gold-border/70 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold"
                        >
                          {b.assetCode}
                          {b.renoiseMaterialId ? `→@${b.renoiseMaterialId}` : `→#${b.bindOrder}`}
                        </span>
                      ))}
                    </div>
                    {clip.agentSelfCheckSummary && (
                      <span className="text-[10px] text-zinc-400">
                        {t("自檢：", "Self-check: ")}
                        {clip.agentSelfCheckSummary}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AgentDispatchDock
        projectId={projectId}
        ideaId={ideaId}
        stage="prompts"
        primaryLabel={t("完整提示詞", "Compile Prompts")}
        disabled={!sbVer}
        disabledHint={
          !sbVer ? t("請先完成 Stage 3 分鏡", "Complete Stage 3 storyboard first") : undefined
        }
        summaryText={
          sbVer
            ? t(
                `按 ${sbVer.data.clips.length} 條 Clip 獨立編譯（零雙重載入）`,
                `Compile ${sbVer.data.clips.length} clip${sbVer.data.clips.length > 1 ? "s" : ""} independently (no double-load)`
              )
            : undefined
        }
        onDispatch={handleDispatch}
      />

      <CanvasExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        projectId={projectId}
        ideaId={ideaId}
        clips={clips}
        onExported={onExportedToCanvas}
      />
    </div>
  );
}
