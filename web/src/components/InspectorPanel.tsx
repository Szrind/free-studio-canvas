import React from "react";
import type { CanvasNode, QuoteResult } from "@studio/shared";
import {
  X,
  Trash2,
  Play,
  Calculator,
  Copy,
  Award,
  RotateCcw,
  Save,
  AlertTriangle,
  Clapperboard,
  Activity,
} from "lucide-react";
import { api } from "../api";
import { useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { useIdeaStore } from "../ideaStore";
import { CircularBalanceGauge } from "./CircularBalanceGauge";

const NODE_TYPE_CODES: Record<CanvasNode["type"], string> = {
  asset: "01·AST",
  prompt: "02·PRM",
  image_gen: "03·IMG",
  video_gen: "04·VID",
  result: "05·RES",
};

function formatCompactUsd(val: number | null | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  return `$${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactCredits(val: number | null | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  return `${Math.round(val).toLocaleString("en-US")} 分`;
}

export function InspectorPanel() {
  const {
    health,
    veniceStatus,
    renoiseStatus,
    currentProjectId,
    episodes,
    currentEpisodeId,
    selectedNodeId,
    setSelectedNodeId,
    setPlatformsModalOpen,
    nodes,
    presets,
    recentJobs,
    patchCanvasSafe,
    refreshProject,
    pushToast,
  } = useStudioStore();
  const openReviewRoom = useIdeaStore((s) => s.openReviewRoom);
  const { t } = useI18n();

  const node = nodes.find((n) => n.id === selectedNodeId);
  const [draft, setDraft] = React.useState<CanvasNode | null>(null);
  const [quote, setQuote] = React.useState<QuoteResult | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setDraft(node ? structuredClone(node) : null);
    setQuote(null);
  }, [selectedNodeId, node]);

  if (!draft || !currentProjectId) return null;

  const saveDraft = async (override?: CanvasNode) => {
    const toSave = override ?? draft;
    const ok = await patchCanvasSafe({ upsertNodes: [toSave] });
    if (ok) pushToast("success", "節點已儲存（已廣播即時同步）");
  };

  const deleteNode = async () => {
    const ok = await patchCanvasSafe({ deleteNodeIds: [draft.id] });
    if (ok) {
      setSelectedNodeId(null);
      pushToast("info", "已刪除節點");
    }
  };

  const handleQuote = async () => {
    setBusy(true);
    try {
      await saveDraft();
      const q = await api.quoteNode(
        currentProjectId,
        draft.id,
        useStudioStore.getState().currentEpisodeId
      );
      setQuote(q);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async () => {
    setBusy(true);
    try {
      await saveDraft();
      // LIVE 正式扣費模式下，先自動免費呼叫官方即時報價並彈出二次確認防誤觸燒錢
      if (health?.providerMode === "live") {
        const latestQuote = await api.quoteNode(
          currentProjectId,
          draft.id,
          useStudioStore.getState().currentEpisodeId
        );
        setQuote(latestQuote);
        const warnText =
          latestQuote.warnings.length > 0
            ? `\n\n⚠️ 注意事項：\n- ${latestQuote.warnings.join("\n- ")}`
            : "";
        const sourceLabel =
          latestQuote.pricingSource === "renoise_estimate_api"
            ? "Renoise 官方即時積分試算"
            : latestQuote.pricingSource === "venice_quote_api"
            ? "Venice 官方即時報價"
            : "預設單價估算";
        const isRenoise =
          latestQuote.provider === "renoise" && typeof latestQuote.estimatedCredits === "number";
        const priceLine = isRenoise
          ? `預估消耗：${latestQuote.estimatedCredits} 積分${
              typeof latestQuote.balanceCredits === "number"
                ? `（目前餘額 ${latestQuote.balanceCredits.toLocaleString()} 積分）`
                : ""
            }（${sourceLabel}）`
          : `預估費用：$${latestQuote.estimatedUsd.toFixed(4)} USD（${sourceLabel}）`;
        const confirmed = window.confirm(
          `【${isRenoise ? "Renoise AI 真實扣分確認" : "Venice AI 真實扣費確認"}】\n\n模型：${latestQuote.modelId}\n${priceLine}${warnText}\n\n確定要立即扣款執行嗎？`
        );
        if (!confirmed) {
          setBusy(false);
          return;
        }
      }
      const res = await api.runNode(currentProjectId, draft.id, {
        episodeId: useStudioStore.getState().currentEpisodeId,
        autoApproveFromUi: true,
      });
      await refreshProject(currentProjectId, true);
      const toastCost =
        res.quote.provider === "renoise" && typeof res.quote.estimatedCredits === "number"
          ? `預估 ${res.quote.estimatedCredits} 積分`
          : `預估 $${res.quote.estimatedUsd.toFixed(4)} USD`;
      pushToast("success", `任務已送出 (${res.job?.jobId})，${toastCost}`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePromote = async (takeId: string) => {
    setBusy(true);
    try {
      const res = await api.promoteMaster(
        currentProjectId,
        draft.id,
        takeId,
        undefined,
        useStudioStore.getState().currentEpisodeId
      );
      pushToast("success", `已晉升至 04_成品母帶：${res.masterPath}`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const filteredPresets = presets.filter((p) =>
    draft.type === "image_gen" ? p.kind === "image" : p.kind === "video"
  );
  const activePreset =
    draft.type === "image_gen" || draft.type === "video_gen"
      ? filteredPresets.find((p) => p.id === draft.data.presetId)
      : undefined;
  const latestNodeJob = recentJobs.find((j) => j.nodeId === draft.id);

  // 雙平台圓形餘額遙測數據（點擊開啟完整雙平台面板）
  const veniceConfigured = Boolean(veniceStatus?.configured ?? health?.veniceConfigured);
  const veniceUsd = veniceStatus?.account?.balances?.USD;
  const venicePct = !veniceConfigured
    ? 0
    : typeof veniceUsd === "number"
    ? Math.min(100, Math.max(12, Math.round((veniceUsd / 1500) * 100)))
    : 76;

  const renoiseConnected = Boolean(renoiseStatus?.connected && !renoiseStatus?.expired);
  const renoiseAcc = renoiseStatus?.account as { balance?: number } | undefined;
  const renoiseBalance = renoiseAcc?.balance;
  const renoisePct = !renoiseConnected
    ? 0
    : typeof renoiseBalance === "number"
    ? Math.min(100, Math.max(12, Math.round((renoiseBalance / 50000) * 100)))
    : 72;

  const typeCode = NODE_TYPE_CODES[draft.type];

  return (
    <div className="fixed inset-y-12 right-0 z-40 flex w-full sm:w-[390px] flex-col border-l border-stroke bg-surface shadow-2xl pb-[env(safe-area-inset-bottom)]">
      {/* 頂部檢視器標題 */}
      <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`font-mono-tech rounded-sm px-1.5 py-0.5 text-[10px] font-bold tracking-wider shrink-0 ${
                draft.type === "result"
                  ? "bg-ink text-obsidian"
                  : draft.type === "prompt" || draft.type === "video_gen"
                  ? "bg-gold text-obsidian"
                  : "border border-stroke bg-panel-high text-ink"
              }`}
            >
              {typeCode}
            </span>
            <div className="truncate text-sm font-semibold text-ink">
              {draft.data.label}
            </div>
          </div>
          <div className="mt-0.5 font-mono-tech text-[10px] text-zinc-500 truncate">
            {draft.type} · {draft.id}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={deleteNode}
            title="刪除節點"
            className="chamfer-sm p-1.5 text-zinc-400 hover:bg-signal/15 hover:text-signal-bright transition-colors duration-100"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setSelectedNodeId(null)}
            className="chamfer-sm p-1.5 text-zinc-400 hover:bg-panel-high hover:text-ink transition-colors duration-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* 通用標題 */}
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-zinc-400">節點名稱</span>
          <input
            value={draft.data.label}
            onChange={(e) =>
              setDraft({
                ...draft,
                data: { ...draft.data, label: e.target.value },
              } as CanvasNode)
            }
            className="w-full rounded-sm border border-stroke bg-obsidian px-3 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
          />
        </label>

        {/* === 1. 參考素材節點 === */}
        {draft.type === "asset" && (
          <div className="space-y-3">
            {draft.data.httpUrl && draft.data.mediaType === "image" && (
              <img
                src={draft.data.httpUrl}
                alt={draft.data.label}
                className="w-full rounded-sm border border-stroke bg-obsidian object-contain max-h-52"
              />
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">資產角色</span>
                <select
                  value={draft.data.assetRole}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: {
                        ...draft.data,
                        assetRole: e.target.value as typeof draft.data.assetRole,
                      },
                    })
                  }
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                >
                  <option value="character">角色 (character)</option>
                  <option value="scene">場景 (scene)</option>
                  <option value="prop">道具 (prop)</option>
                  <option value="style">風格 (style)</option>
                  <option value="audio">音色 (audio)</option>
                  <option value="reference_video">原片參考</option>
                  <option value="other">其他</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">編號 (如 C01 / P01)</span>
                <input
                  value={draft.data.assetCode || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: { ...draft.data, assetCode: e.target.value || undefined },
                    })
                  }
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-gold">
                Renoise Material ID（已啟用｜免重傳直引）
              </span>
              <input
                value={draft.data.externalRefs?.renoiseMaterialId || ""}
                placeholder="material:100001"
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    data: {
                      ...draft.data,
                      externalRefs: e.target.value
                        ? { ...draft.data.externalRefs, renoiseMaterialId: e.target.value }
                        : undefined,
                    },
                  })
                }
                className="w-full rounded-sm border border-gold-border/70 bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-gold-light focus:border-gold focus:outline-none"
              />
            </label>
            <div className="rounded-sm border border-stroke bg-obsidian p-2 font-mono-tech text-[10px] text-zinc-400 break-all">
              {t("主機檔案路徑：", "Host file path: ")}
              {draft.data.filePath || t("（僅外部參考）", "(External ref only)")}
            </div>
          </div>
        )}

        {/* === 2. 提示詞節點 === */}
        {draft.type === "prompt" && (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">來源標註</span>
              <select
                value={draft.data.sourceTag}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    data: { ...draft.data, sourceTag: e.target.value },
                  })
                }
                className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              >
                <option value="AI 編導編譯">AI 編導編譯</option>
                <option value="AI 代理改寫">AI 代理改寫</option>
                <option value="手動微調">手動微調</option>
                <option value="復刻結構初始化">復刻結構初始化</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-gold">
                原樣提示詞正文（絕不自動潤飾改寫）
              </span>
              <textarea
                rows={12}
                value={draft.data.content}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    data: { ...draft.data, content: e.target.value },
                  })
                }
                className="w-full rounded-sm border border-gold-border/60 bg-obsidian p-2.5 leading-relaxed text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              />
            </label>

            {draft.data.history && draft.data.history.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-400">
                  版本紀錄（點擊還原）
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {[...draft.data.history].reverse().map((h) => (
                    <button
                      key={h.version}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          data: { ...draft.data, content: h.content },
                        })
                      }
                      className="chamfer-sm flex w-full items-center justify-between border border-stroke bg-panel px-2.5 py-1.5 text-left hover:border-gold transition-colors duration-100"
                    >
                      <span className="truncate text-[11px] text-zinc-300">
                        <span className="font-mono-tech text-gold">v{h.version}</span> ({h.author})：
                        {h.content.slice(0, 28)}...
                      </span>
                      <RotateCcw className="h-3 w-3 shrink-0 text-gold" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === 3. 生圖 / 影片生成節點 === */}
        {(draft.type === "image_gen" || draft.type === "video_gen") && (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">外部預設模型 (presets.json)</span>
              <select
                value={draft.data.presetId}
                onChange={(e) => {
                  const chosen = filteredPresets.find((p) => p.id === e.target.value);
                  if (!chosen) return;
                  if (draft.type === "image_gen") {
                    setDraft({
                      ...draft,
                      data: {
                        ...draft.data,
                        provider: chosen.provider as "venice" | "renoise" | "mock",
                        presetId: chosen.id,
                        mode: (chosen.mode as typeof draft.data.mode) || "text_to_image",
                        params: { ...chosen.defaults },
                      },
                    });
                  } else {
                    setDraft({
                      ...draft,
                      data: {
                        ...draft.data,
                        provider: chosen.provider as "venice" | "renoise" | "mock",
                        presetId: chosen.id,
                        params: { ...chosen.defaults },
                      },
                    });
                  }
                }}
                className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
              >
                {filteredPresets.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.enabled === false}>
                    {p.displayName} {p.enabled === false ? "[Phase 3]" : ""}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">畫幅比例</span>
                <select
                  value={String(draft.data.params?.aspect_ratio || "21:9")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: {
                        ...draft.data,
                        params: { ...draft.data.params, aspect_ratio: e.target.value },
                      },
                    } as CanvasNode)
                  }
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                >
                  <option value="21:9">21:9 電影寬銀幕</option>
                  <option value="16:9">16:9 橫式</option>
                  <option value="9:16">9:16 直式短劇</option>
                  <option value="1:1">1:1 方形</option>
                  <option value="adaptive">adaptive（跟隨首幀）</option>
                </select>
              </label>

              {draft.type === "video_gen" && (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">解析度（建議先 480p）</span>
                    <select
                      value={String(
                        draft.data.params?.resolution ||
                          activePreset?.supportedResolutions?.[0] ||
                          "480p"
                      )}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          data: {
                            ...draft.data,
                            params: { ...draft.data.params, resolution: e.target.value },
                          },
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      {(activePreset?.supportedResolutions ?? ["480p", "720p", "1080p"]).map(
                        (r) => (
                          <option key={r} value={r}>
                            {r === "480p" ? "480p 初稿驗收" : r === "720p" ? "720p 正式母帶" : r}
                          </option>
                        )
                      )}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">時長</span>
                    <select
                      value={String(
                        draft.data.params?.duration ||
                          activePreset?.supportedDurations?.[0] ||
                          "10s"
                      )}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          data: {
                            ...draft.data,
                            params: { ...draft.data.params, duration: e.target.value },
                          },
                        })
                      }
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    >
                      {(
                        activePreset?.supportedDurations ?? [
                          "4s",
                          "5s",
                          "8s",
                          "10s",
                          "15s",
                          "20s",
                          "30s",
                        ]
                      ).map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-2 pt-5 text-zinc-200">
                    <input
                      type="checkbox"
                      checked={draft.data.params?.audio !== false}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          data: {
                            ...draft.data,
                            params: { ...draft.data.params, audio: e.target.checked },
                          },
                        })
                      }
                      className="accent-gold"
                    />
                    原生音畫同步
                  </label>
                </>
              )}
            </div>

            {draft.type === "image_gen" && activePreset?.supportedResolutions && (
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">生圖解析度</span>
                <select
                  value={String(
                    draft.data.params?.resolution || activePreset.supportedResolutions[0]
                  )}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: {
                        ...draft.data,
                        params: { ...draft.data.params, resolution: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-sm border border-stroke bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                >
                  {activePreset.supportedResolutions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                disabled={busy}
                onClick={handleQuote}
                className="chamfer-sm inline-flex items-center justify-center gap-1.5 border border-gold-border bg-panel py-2 font-medium text-gold hover:bg-gold/10 transition-colors duration-100 disabled:opacity-40"
              >
                <Calculator className="h-3.5 w-3.5 text-gold" />
                試算報價
              </button>
              <button
                disabled={busy}
                onClick={handleRun}
                className="chamfer-sm inline-flex items-center justify-center gap-1.5 bg-gold py-2 font-semibold text-obsidian hover:bg-gold-light transition-colors duration-100 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                {health?.providerMode === "live" ? "正式扣費執行" : "模擬執行"}
              </button>
            </div>

            {quote && (
              <div className="chamfer-card border border-gold-border bg-gold/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-200">
                    {quote.pricingSource === "renoise_estimate_api"
                      ? "Renoise 官方即時試算"
                      : quote.pricingSource === "venice_quote_api"
                      ? "Venice 即時官方報價"
                      : "Dry-Run 試算結果"}
                  </span>
                  <span className="font-mono-tech font-bold text-gold">
                    {quote.provider === "renoise" && typeof quote.estimatedCredits === "number"
                      ? `${quote.estimatedCredits} 積分`
                      : `$${quote.estimatedUsd.toFixed(4)} USD`}
                  </span>
                </div>
                {typeof quote.balanceCredits === "number" && (
                  <div className="font-mono-tech text-[10px] text-ink">
                    目前 Renoise 餘額：{quote.balanceCredits.toLocaleString()} 積分
                  </div>
                )}
                {quote.warnings.map((w, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 text-[11px] text-gold-light">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gold" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {latestNodeJob && (
              <div
                className={`chamfer-sm border p-3 space-y-1 text-[11px] ${
                  latestNodeJob.status === "FAILED"
                    ? "border-signal bg-signal/15 text-ink"
                    : latestNodeJob.status === "SUCCEEDED"
                    ? "border-gold-border bg-gold/10 text-gold-light"
                    : "border-stroke bg-panel text-zinc-300"
                }`}
              >
                <div className="flex items-center justify-between font-mono-tech text-[10px]">
                  <span>最近任務：{latestNodeJob.jobId}</span>
                  <span>
                    {latestNodeJob.status} ({latestNodeJob.progressPct}%)
                  </span>
                </div>
                {latestNodeJob.error && (
                  <div className="whitespace-pre-wrap pt-1 text-[11px] text-signal-bright">
                    {latestNodeJob.error}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* === 4. 結果與版本櫃節點 === */}
        {draft.type === "result" && (
          <div className="space-y-3">
            {draft.data.takes.length === 0 ? (
              <div className="chamfer-card border border-dashed border-stroke py-8 text-center text-zinc-500">
                尚無任何生成版本
              </div>
            ) : (
              draft.data.takes.map((take) => {
                const isSelected = draft.data.selectedTakeId === take.takeId;
                return (
                  <div
                    key={take.takeId}
                    className={`chamfer-card border p-3 space-y-2 ${
                      isSelected
                        ? "border-gold bg-gold/10 gold-border-glow"
                        : "border-stroke bg-panel"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        onClick={() => {
                          const next: CanvasNode = {
                            ...draft,
                            data: { ...draft.data, selectedTakeId: take.takeId },
                          };
                          setDraft(next);
                          void saveDraft(next);
                        }}
                        className="font-mono-tech font-bold text-gold hover:text-gold-light hover:underline"
                      >
                        {take.takeId} {isSelected ? "★ 定選" : "（設為主版本）"}
                      </button>
                      <span className="font-mono-tech text-[10px] text-zinc-400">
                        {take.resolution || ""} {take.durationSec ? `· ${take.durationSec}s` : ""}
                        {typeof take.costCredits === "number" ? ` · ${take.costCredits}積分` : ""}
                      </span>
                    </div>

                    {(take.externalRefs?.renoiseTaskId || take.externalRefs?.renoiseMaterialId) && (
                      <div className="flex flex-wrap gap-1 font-mono-tech text-[10px]">
                        {take.externalRefs.renoiseTaskId && (
                          <span className="rounded-sm border border-gold-border/60 bg-obsidian px-1.5 py-0.5 text-gold">
                            @{take.externalRefs.renoiseTaskId}
                          </span>
                        )}
                        {take.externalRefs.renoiseMaterialId && (
                          <span className="rounded-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-ink">
                            @{take.externalRefs.renoiseMaterialId}
                          </span>
                        )}
                      </div>
                    )}

                    {take.mediaType === "video" ? (
                      <video
                        src={take.httpUrl}
                        poster={take.thumbUrl}
                        preload="metadata"
                        controls
                        playsInline
                        className="w-full rounded-sm border border-stroke bg-black max-h-48"
                      />
                    ) : (
                      <img
                        src={take.httpUrl}
                        alt={take.takeId}
                        className="w-full rounded-sm border border-stroke bg-black max-h-44 object-contain"
                      />
                    )}

                    <div className="rounded-sm border border-stroke bg-obsidian p-1.5 font-mono-tech text-[10px] text-zinc-400 break-all">
                      {take.filePath}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        openReviewRoom({
                          projectId: currentProjectId,
                          episodeId: currentEpisodeId,
                          episodeName:
                            episodes.find((e) => e.episodeId === currentEpisodeId)?.name ||
                            "主畫布",
                          nodeId: draft.id,
                          nodeLabel: draft.data.label,
                          originMeta: draft.data.originMeta,
                          take,
                        })
                      }
                      className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-gold/15 py-1.5 text-[11px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors duration-100"
                    >
                      <Clapperboard className="h-3.5 w-3.5" />
                      🎬 21:9 審片室（微步慢放／六關回灌）
                    </button>

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          void navigator.clipboard.writeText(take.filePath);
                          pushToast("info", t("已複製主機檔案路徑", "Copied host file path"));
                        }}
                        className="chamfer-sm flex-1 inline-flex items-center justify-center gap-1 border border-stroke bg-obsidian py-1.5 text-[11px] text-zinc-200 hover:border-gold-border hover:text-gold transition-colors duration-100"
                      >
                        <Copy className="h-3 w-3" />
                        複製路徑
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => handlePromote(take.takeId)}
                        className="chamfer-sm flex-1 inline-flex items-center justify-center gap-1 bg-gold py-1.5 text-[11px] font-semibold text-obsidian hover:bg-gold-light transition-colors duration-100 disabled:opacity-40"
                      >
                        <Award className="h-3 w-3" />
                        晉升至 04_成品母帶
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 雙平台圓形餘額遙測卡（方案 01 右側面板核心儀表，點擊直達雙平台面板） */}
      <div className="border-t border-stroke bg-obsidian/80 px-3 pt-2.5 pb-2 space-y-2">
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1.5 font-mono-tech font-bold tracking-wider text-zinc-400 uppercase">
            <Activity className="h-3 w-3 text-gold" />
            雙平台餘額遙測
          </span>
          <button
            type="button"
            onClick={() => setPlatformsModalOpen(true)}
            className="font-mono-tech text-[10px] text-gold hover:text-gold-light hover:underline"
          >
            詳細儀表 →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setPlatformsModalOpen(true, "venice")}
            className="chamfer-sm flex items-center gap-2 border border-stroke bg-panel px-2.5 py-2 text-left hover:border-gold-border transition-colors duration-100"
          >
            <CircularBalanceGauge
              size={42}
              pct={venicePct}
              centerText={veniceConfigured ? "USD" : "OFF"}
              tone={veniceConfigured ? "gold" : "signal"}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold text-zinc-300 truncate">
                  Venice
                </span>
                <span
                  className={`font-mono-tech text-[9px] font-bold uppercase ${
                    health?.providerMode === "live" ? "text-signal-bright" : "text-zinc-500"
                  }`}
                >
                  {health?.providerMode === "live" ? "LIVE" : "MOCK"}
                </span>
              </div>
              <div className="font-mono-tech text-xs font-bold text-gold truncate">
                {veniceConfigured
                  ? typeof veniceUsd === "number"
                    ? formatCompactUsd(veniceUsd)
                    : "已連線"
                  : "未設定"}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setPlatformsModalOpen(true, "renoise")}
            className="chamfer-sm flex items-center gap-2 border border-stroke bg-panel px-2.5 py-2 text-left hover:border-gold-border transition-colors duration-100"
          >
            <CircularBalanceGauge
              size={42}
              pct={renoisePct}
              centerText={renoiseConnected ? "積分" : "OFF"}
              tone={renoiseConnected ? "white" : "signal"}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-semibold text-zinc-300 truncate">
                  Renoise
                </span>
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    renoiseConnected ? "bg-ink" : "bg-signal"
                  }`}
                />
              </div>
              <div className="font-mono-tech text-xs font-bold text-ink truncate">
                {renoiseConnected
                  ? typeof renoiseBalance === "number"
                    ? formatCompactCredits(renoiseBalance)
                    : "已授權"
                  : "未連結"}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* 底部儲存鍵 */}
      <div className="border-t border-stroke bg-surface p-3">
        <button
          onClick={() => void saveDraft()}
          className="chamfer-sm flex w-full items-center justify-center gap-1.5 bg-gold py-2 text-xs font-semibold text-obsidian hover:bg-gold-light transition-colors duration-100"
        >
          <Save className="h-3.5 w-3.5" />
          儲存變更（樂觀鎖防互蓋）
        </button>
      </div>
    </div>
  );
}
