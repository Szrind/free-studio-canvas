import React from "react";
import { createPortal } from "react-dom";
import {
  parsePromptShotSegments,
  type CameraStyleCategory,
  type CanvasNode,
  type QuoteResult,
} from "@studio/shared";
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
  Maximize2,
  Video,
  Search,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  Table2,
} from "lucide-react";
import { api } from "../api";
import { formatFocalLengthHint, formatSourceTagLabel, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { useIdeaStore } from "../ideaStore";
import { getPresetDisplayName } from "../utils/modelDisplay";
import {
  buildRenoiseMaterialThumbUrl,
  sanitizeSafeMediaUrl,
} from "../utils/safeMediaUrl";
import { CameraMotionPreview } from "./CameraMotionPreview";
import { CircularBalanceGauge } from "./CircularBalanceGauge";
import { computeInlineDiff } from "./idea/simpleDiff";

const NODE_TYPE_CODES: Record<CanvasNode["type"], string> = {
  asset: "01·AST",
  prompt: "02·PRM",
  camera_motion: "06·CAM",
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

function formatCompactCredits(
  val: number | null | undefined,
  isEn: boolean
): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  return `${Math.round(val).toLocaleString("en-US")}${isEn ? " pts" : " 分"}`;
}

const PromptInlineDiff = React.memo(function PromptInlineDiff({
  oldText,
  newText,
}: {
  oldText: string;
  newText: string;
}) {
  const segs = React.useMemo(
    () => computeInlineDiff(oldText, newText),
    [oldText, newText]
  );
  return (
    <div className="max-h-48 overflow-y-auto rounded-sm border border-stroke bg-obsidian p-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words">
      {segs.map((seg, i) => (
        <span
          key={i}
          className={
            seg.type === "removed"
              ? "bg-red-500/20 text-red-200 line-through"
              : seg.type === "added"
              ? "bg-emerald-500/20 text-emerald-200"
              : "text-zinc-300"
          }
        >
          {seg.text}
        </span>
      ))}
    </div>
  );
});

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
    openCameraDeck,
    nodes,
    edges,
    presets,
    styleLibrary,
    recentJobs,
    patchCanvasSafe,
    refreshProject,
    pushToast,
  } = useStudioStore();
  const openReviewRoom = useIdeaStore((s) => s.openReviewRoom);
  const openLightbox = useIdeaStore((s) => s.openLightbox);
  const { t, isEn } = useI18n();

  const node = nodes.find((n) => n.id === selectedNodeId);
  const [draft, setDraft] = React.useState<CanvasNode | null>(null);
  const [quote, setQuote] = React.useState<QuoteResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [camAutoBusy, setCamAutoBusy] = React.useState(false);
  const [promptCamTableOpen, setPromptCamTableOpen] = React.useState(false);
  const [camFilterCat, setCamFilterCat] = React.useState<"all" | CameraStyleCategory>("all");
  const [camSearchQuery, setCamSearchQuery] = React.useState("");
  const [camChangeNote, setCamChangeNote] = React.useState("");
  const [customShotTag, setCustomShotTag] = React.useState("");
  const [diffVersion, setDiffVersion] = React.useState<number | null>(null);
  const [restoringVer, setRestoringVer] = React.useState<number | null>(null);
  const [promptModalOpen, setPromptModalOpen] = React.useState(false);
  const [assetThumbFailed, setAssetThumbFailed] = React.useState(false);
  const [debouncedMatId, setDebouncedMatId] = React.useState("");

  const lastSyncedNodeIdRef = React.useRef<string | null>(null);
  const lastSyncedNodeJsonRef = React.useRef<string>("");
  const draftRef = React.useRef<CanvasNode | null>(null);
  const savingRef = React.useRef(false);
  const camAutoBusyRef = React.useRef(false);
  draftRef.current = draft;

  // 僅於切換節點或伺服器端該節點內容真實異動時同步草稿，防止 8 秒背景輪詢／SSE 覆寫未儲存提示詞
  React.useEffect(() => {
    const serialized = node ? JSON.stringify(node) : "";
    const idChanged = lastSyncedNodeIdRef.current !== selectedNodeId;
    if (!idChanged && serialized === lastSyncedNodeJsonRef.current) {
      return;
    }
    lastSyncedNodeIdRef.current = selectedNodeId;
    lastSyncedNodeJsonRef.current = serialized;
    setDraft(node ? structuredClone(node) : null);
    if (node?.type === "camera_motion") {
      setCamChangeNote(node.data.changeRequest?.note ?? "");
    }
    if (idChanged) {
      setQuote(null);
      setAssetThumbFailed(false);
      setPromptModalOpen(false);
      setPromptCamTableOpen(false);
      setDiffVersion(null);
      setCustomShotTag("");
      if (node?.type !== "camera_motion") {
        setCamChangeNote("");
      }
      setDebouncedMatId(
        node?.type === "asset"
          ? node.data.externalRefs?.renoiseMaterialId?.trim() || ""
          : ""
      );
    }
  }, [selectedNodeId, node]);

  // Renoise Material ID 縮圖 500ms 防抖，避免逐字輸入時連續觸發縮圖代理查詢
  const rawDraftMatId =
    draft?.type === "asset"
      ? draft.data.externalRefs?.renoiseMaterialId?.trim() || ""
      : "";
  React.useEffect(() => {
    if (rawDraftMatId === debouncedMatId) return;
    if (!rawDraftMatId) {
      setDebouncedMatId("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedMatId(rawDraftMatId);
      setAssetThumbFailed(false);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [rawDraftMatId, debouncedMatId]);

  const saveDraft = React.useCallback(
    async (
      override?: CanvasNode,
      options?: { skipCamAutoGuard?: boolean }
    ): Promise<boolean> => {
      const toSave = override ?? draftRef.current;
      if (!toSave || savingRef.current) return false;
      if (!options?.skipCamAutoGuard && camAutoBusyRef.current) {
        const enNow = useStudioStore.getState().uiLang === "en";
        pushToast(
          "info",
          enNow
            ? "Parsing camera cards, please wait..."
            : "正在自動拆解運鏡卡，請稍候再儲存"
        );
        return false;
      }
      savingRef.current = true;
      setSaving(true);
      try {
        const ok = await patchCanvasSafe({ upsertNodes: [toSave] });
        if (ok) {
          lastSyncedNodeJsonRef.current = JSON.stringify(toSave);
          const enNow = useStudioStore.getState().uiLang === "en";
          pushToast(
            "success",
            enNow
              ? "Node saved & synced live"
              : "節點已儲存（已廣播即時同步）"
          );
        }
        return ok;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [patchCanvasSafe, pushToast]
  );

  React.useEffect(() => {
    if (!promptModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (useIdeaStore.getState().lightboxImage) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        setPromptModalOpen(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveDraft();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [promptModalOpen, saveDraft]);

  if (!draft || !currentProjectId) return null;

  const deleteNode = async () => {
    const ok = await patchCanvasSafe({ deleteNodeIds: [draft.id] });
    if (ok) {
      setSelectedNodeId(null);
      pushToast("info", t("已刪除節點", "Node deleted"));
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

  const handleAutoAttachCameraCards = async () => {
    if (draft.type !== "prompt" || camAutoBusyRef.current) return;
    if (savingRef.current) {
      pushToast(
        "info",
        t("目前正在儲存中，請稍候再按", "Saving in progress, please try again shortly")
      );
      return;
    }
    if (!draft.data.content.trim()) {
      pushToast("warn", t("請先輸入提示詞內容再拆解運鏡卡", "Please enter prompt text first"));
      return;
    }
    camAutoBusyRef.current = true;
    setCamAutoBusy(true);
    try {
      const saved = await saveDraft(undefined, { skipCamAutoGuard: true });
      if (!saved) return;
      const latestRev = useStudioStore.getState().revision;
      const res = await api.autoAttachCameraCards(currentProjectId, {
        expectedRevision: latestRev,
        episodeId: useStudioStore.getState().currentEpisodeId,
        promptNodeId: draft.id,
        replaceExisting: true,
      });
      await refreshProject(currentProjectId, true);
      setPromptCamTableOpen(true);
      pushToast(
        "success",
        t(
          `已拆解 ${res.createdNodeIds.length} 鏡運鏡並收入「運鏡折疊卡表」（不佔畫布，點開即可查看或修改）`,
          `Parsed ${res.createdNodeIds.length} shots into the collapsible Camera Card Table — click to inspect or edit`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      camAutoBusyRef.current = false;
      setCamAutoBusy(false);
    }
  };

  const handleRestorePromptVersion = async (targetVersion: number) => {
    if (draft.type !== "prompt" || restoringVer !== null) return;
    if (savingRef.current || camAutoBusyRef.current) {
      pushToast(
        "info",
        t("目前正在儲存或拆解運鏡卡，請稍候再還原", "Save or camera parse in progress, please wait")
      );
      return;
    }
    setRestoringVer(targetVersion);
    try {
      const latestRev = useStudioStore.getState().revision;
      const res = await api.restorePromptVersion(currentProjectId, {
        expectedRevision: latestRev,
        episodeId: useStudioStore.getState().currentEpisodeId,
        promptNodeId: draft.id,
        targetVersion,
        restoreCameraCards: true,
      });
      await refreshProject(currentProjectId, true);
      setDiffVersion(null);
      pushToast(
        "success",
        t(
          `已還原至 v${targetVersion}（原內容已自動備份為 v${res.backupVersion}${
            res.restoredCameraNodeIds.length > 0
              ? `，並同步還原 ${res.restoredCameraNodeIds.length} 張運鏡卡`
              : ""
          }）`,
          `Restored to v${targetVersion} (backed up as v${res.backupVersion}${
            res.restoredCameraNodeIds.length > 0
              ? `, restored ${res.restoredCameraNodeIds.length} camera card(s)`
              : ""
          })`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRestoringVer(null);
    }
  };

  const handleMarkCameraChange = async (nextPending: boolean) => {
    if (draft.type !== "camera_motion") return;
    const baseStyleId =
      draft.data.appliedCameraStyleId ||
      draft.data.changeRequest?.fromCameraStyleId ||
      draft.data.cameraStyleId;
    const updated: Extract<CanvasNode, { type: "camera_motion" }> = nextPending
      ? {
          ...draft,
          data: {
            ...draft.data,
            appliedCameraStyleId: baseStyleId,
            pendingPromptSync: true,
            changeRequest: {
              fromCameraStyleId: baseStyleId,
              toCameraStyleId: draft.data.cameraStyleId,
              note: camChangeNote.trim().slice(0, 400) || undefined,
              requestedAt: new Date().toISOString(),
              requestedBy: "user",
            },
          },
        }
      : {
          ...draft,
          data: {
            ...draft.data,
            pendingPromptSync: false,
            changeRequest: undefined,
          },
        };
    setDraft(updated);
    const ok = await saveDraft(updated);
    if (ok && !nextPending) {
      setCamChangeNote("");
    }
    if (ok && nextPending) {
      pushToast(
        "success",
        t(
          "已標注待改提示詞！現在可直接回 Antigravity / Hermes 說「我修改了這一集的運鏡，請查看」",
          "Flagged for prompt update. Tell Antigravity / Hermes to review your camera change."
        )
      );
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
            ? isEn
              ? `\n\n⚠️ Warnings:\n- ${latestQuote.warnings.join("\n- ")}`
              : `\n\n⚠️ 注意事項：\n- ${latestQuote.warnings.join("\n- ")}`
            : "";
        const sourceLabel =
          latestQuote.pricingSource === "renoise_estimate_api"
            ? t("Renoise 官方即時積分試算", "Renoise live credit estimate")
            : latestQuote.pricingSource === "venice_quote_api"
            ? t("Venice 官方即時報價", "Venice live quote")
            : t("預設單價估算", "Default rate estimate");
        const isRenoise =
          latestQuote.provider === "renoise" && typeof latestQuote.estimatedCredits === "number";
        const priceLine = isRenoise
          ? t(
              `預估消耗：${latestQuote.estimatedCredits} 積分${
                typeof latestQuote.balanceCredits === "number"
                  ? `（目前餘額 ${latestQuote.balanceCredits.toLocaleString()} 積分）`
                  : ""
              }（${sourceLabel}）`,
              `Estimated: ${latestQuote.estimatedCredits} pts${
                typeof latestQuote.balanceCredits === "number"
                  ? ` (Balance: ${latestQuote.balanceCredits.toLocaleString()} pts)`
                  : ""
              } (${sourceLabel})`
            )
          : t(
              `預估費用：$${latestQuote.estimatedUsd.toFixed(4)} USD（${sourceLabel}）`,
              `Estimated: $${latestQuote.estimatedUsd.toFixed(4)} USD (${sourceLabel})`
            );
        const confirmed = window.confirm(
          t(
            `【${isRenoise ? "Renoise AI 真實扣分確認" : "Venice AI 真實扣費確認"}】\n\n模型：${latestQuote.modelId}\n${priceLine}${warnText}\n\n確定要立即扣款執行嗎？`,
            `[${isRenoise ? "Renoise AI Paid Run" : "Venice AI Paid Run"}]\n\nModel: ${latestQuote.modelId}\n${priceLine}${warnText}\n\nProceed and charge now?`
          )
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
          ? t(`預估 ${res.quote.estimatedCredits} 積分`, `Est. ${res.quote.estimatedCredits} pts`)
          : t(`預估 $${res.quote.estimatedUsd.toFixed(4)} USD`, `Est. $${res.quote.estimatedUsd.toFixed(4)} USD`);
      pushToast(
        "success",
        t(
          `任務已送出 (${res.job?.jobId})，${toastCost}`,
          `Job submitted (${res.job?.jobId}), ${toastCost}`
        )
      );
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
      pushToast(
        "success",
        t(`已晉升至 04_成品母帶：${res.masterPath}`, `Promoted to Master: ${res.masterPath}`)
      );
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
    <>
    <div
      className={`fixed inset-y-12 right-0 z-40 flex w-full ${
        draft.type === "prompt" ? "sm:w-[460px]" : "sm:w-[390px]"
      } flex-col border-l border-stroke bg-surface shadow-2xl pb-[env(safe-area-inset-bottom)]`}
    >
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
            title={t("刪除節點", "Delete node")}
            aria-label={t("刪除節點", "Delete node")}
            className="chamfer-sm p-1.5 text-zinc-400 hover:bg-signal/15 hover:text-signal-bright transition-colors duration-100"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setSelectedNodeId(null)}
            title={t("關閉檢視器", "Close inspector")}
            aria-label={t("關閉檢視器", "Close inspector")}
            className="chamfer-sm p-1.5 text-zinc-400 hover:bg-panel-high hover:text-ink transition-colors duration-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {/* 通用標題 */}
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-zinc-400">
            {t("節點名稱", "Node Label")}
          </span>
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
        {draft.type === "asset" && (() => {
          const matId = draft.data.externalRefs?.renoiseMaterialId?.trim();
          const safeHttpUrl = sanitizeSafeMediaUrl(draft.data.httpUrl, currentProjectId);
          const assetPreviewUrl =
            safeHttpUrl ||
            (draft.data.mediaType === "image"
              ? buildRenoiseMaterialThumbUrl(debouncedMatId)
              : undefined);
          return (
          <div className="space-y-3">
            {assetPreviewUrl && draft.data.mediaType === "image" && !assetThumbFailed && (
              <button
                type="button"
                onClick={() =>
                  openLightbox({
                    url: assetPreviewUrl,
                    title: draft.data.label,
                    subtitle: matId ? `@${matId}` : undefined,
                  })
                }
                title={t("點擊放大檢視參考圖", "Tap to zoom reference image")}
                className="block w-full cursor-zoom-in focus:outline-none"
              >
                <img
                  src={assetPreviewUrl}
                  alt={draft.data.label}
                  loading="lazy"
                  onError={() => setAssetThumbFailed(true)}
                  className="w-full rounded-sm border border-stroke bg-obsidian object-contain max-h-56 hover:border-gold transition-colors"
                />
              </button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("資產角色", "Asset Role")}
                </span>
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
                  <option value="character">{t("角色 (character)", "Character")}</option>
                  <option value="scene">{t("場景 (scene)", "Scene")}</option>
                  <option value="prop">{t("道具 (prop)", "Prop")}</option>
                  <option value="style">{t("風格 (style)", "Style")}</option>
                  <option value="audio">{t("音色 (audio)", "Voice / Audio")}</option>
                  <option value="reference_video">{t("原片參考", "Reference Video")}</option>
                  <option value="other">{t("其他", "Other")}</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("編號 (如 C01 / P01)", "Code (e.g. C01 / P01)")}
                </span>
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
              <span className="text-[11px] text-gold-light">
                {t(
                  "Renoise Material ID（已啟用｜免重傳直引）",
                  "Renoise Material ID (Direct Ref)"
                )}
              </span>
              <input
                value={draft.data.externalRefs?.renoiseMaterialId || ""}
                placeholder="material:100001"
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    data: {
                      ...draft.data,
                      externalRefs: e.target.value
                        ? { ...draft.data.externalRefs, renoiseMaterialId: e.target.value }
                        : undefined,
                    },
                  });
                }}
                className="w-full rounded-sm border border-gold-border/70 bg-obsidian px-2.5 py-1.5 font-mono-tech text-base sm:text-xs text-gold-light focus:border-gold focus:outline-none"
              />
            </label>
            <div className="rounded-sm border border-stroke bg-obsidian p-2 font-mono-tech text-[10px] text-zinc-400 break-all">
              {t("主機檔案路徑：", "Host file path: ")}
              {draft.data.filePath || t("（僅外部參考）", "(External ref only)")}
            </div>
          </div>
          );
        })()}

        {/* === 2. 提示詞節點 === */}
        {draft.type === "prompt" && (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">
                {t("來源標註", "Source Tag")}
              </span>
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
                <option value="AI 編導編譯">{t("AI 編導編譯", "AI Director Compiled")}</option>
                <option value="AI 代理改寫">{t("AI 代理改寫", "AI Agent Rewrite")}</option>
                <option value="手動微調">{t("手動微調", "Manual Edit")}</option>
                <option value="復刻結構初始化">{t("復刻結構初始化", "Replication Init")}</option>
                {draft.data.sourceTag &&
                  ![
                    "AI 編導編譯",
                    "AI 代理改寫",
                    "手動微調",
                    "復刻結構初始化",
                  ].includes(draft.data.sourceTag) && (
                    <option value={draft.data.sourceTag}>
                      {formatSourceTagLabel(draft.data.sourceTag, isEn)}
                    </option>
                  )}
              </select>
            </label>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[11px] font-medium text-gold-light">
                  {t(
                    "原樣提示詞正文（絕不自動潤飾改寫）",
                    "Verbatim Prompt (Never Auto-Rewritten)"
                  )}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono-tech text-[10px] text-zinc-400">
                    {draft.data.content.length.toLocaleString()} {t("字", "chars")}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(draft.data.content);
                      pushToast("info", t("已複製完整提示詞", "Prompt copied"));
                    }}
                    title={t("複製完整提示詞", "Copy full prompt")}
                    className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-1.5 py-1 text-[10px] text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
                  >
                    <Copy className="h-3 w-3" />
                    {t("複製", "Copy")}
                  </button>
                  <button
                    type="button"
                    disabled={camAutoBusy || saving}
                    onClick={() => void handleAutoAttachCameraCards()}
                    title={t(
                      "免費掃描本段時間碼並自動拆解 06·CAM 運鏡基準卡（純視覺參考，生片絕不重複拼接）",
                      "Scan timestamps and auto-attach 06·CAM reference cards ($0)"
                    )}
                    className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-panel px-2 py-1 text-[10px] font-semibold text-gold hover:bg-gold hover:text-obsidian disabled:opacity-40 transition-colors"
                  >
                    <Video className="h-3 w-3" />
                    {camAutoBusy
                      ? t("拆解中…", "Parsing...")
                      : t("自動運鏡卡", "Cam Cards")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptModalOpen(true)}
                    title={t("彈出大視窗查看與修改提示詞", "Open full-size prompt editor")}
                    className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2 py-1 text-[10px] font-bold text-gold-light hover:bg-gold hover:text-obsidian transition-colors"
                  >
                    <Maximize2 className="h-3 w-3" />
                    {t("放大編輯", "Expand")}
                  </button>
                </div>
              </div>
              <textarea
                rows={18}
                value={draft.data.content}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    data: { ...draft.data, content: e.target.value },
                  })
                }
                className="w-full min-h-[340px] h-[calc(100dvh-430px)] max-h-[680px] resize-y rounded-sm border border-gold-border/60 bg-obsidian p-3 leading-6 text-base sm:text-[13px] text-ink focus:border-gold focus:outline-none"
              />
            </div>

            {/* 本段提示詞的折疊運鏡卡表（預設折疊，點擊即展開查看或切換修改運鏡） */}
            {(() => {
              const linkedEdges = edges
                .filter(
                  (e) =>
                    e.target === draft.id &&
                    (e.targetHandle === "camera_ref" ||
                      nodes.some(
                        (n) => n.id === e.source && n.type === "camera_motion"
                      ))
                )
                .sort((a, b) => (a.data?.order ?? 999) - (b.data?.order ?? 999));
              const linkedCams = linkedEdges
                .map((e) =>
                  nodes.find(
                    (n): n is Extract<CanvasNode, { type: "camera_motion" }> =>
                      n.id === e.source && n.type === "camera_motion"
                  )
                )
                .filter(
                  (n): n is Extract<CanvasNode, { type: "camera_motion" }> =>
                    Boolean(n)
                );
              if (linkedCams.length === 0) return null;
              const pendingCnt = linkedCams.filter((c) =>
                Boolean(c.data.pendingPromptSync)
              ).length;
              const allCams = styleLibrary?.cameraStyles ?? [];
              return (
                <div className="chamfer-sm border border-gold-border/60 bg-panel overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-obsidian/60">
                    <button
                      type="button"
                      onClick={() => setPromptCamTableOpen((v) => !v)}
                      className="flex flex-1 min-w-0 items-center gap-1.5 text-left"
                    >
                      <Video className="h-3.5 w-3.5 shrink-0 text-gold" />
                      <span className="truncate text-[11px] font-bold text-gold-light">
                        {t(
                          `已折疊運鏡卡表（${linkedCams.length} 鏡）`,
                          `Camera Card Table (${linkedCams.length})`
                        )}
                      </span>
                      {pendingCnt > 0 && (
                        <span className="font-mono-tech rounded-sm border border-amber-400/70 bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-200 shrink-0">
                          {t(`待修 ${pendingCnt}`, `${pendingCnt} pending`)}
                        </span>
                      )}
                      {promptCamTableOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 text-zinc-400 ml-auto" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400 ml-auto" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openCameraDeck({
                          promptId: draft.id,
                          pendingOnly: false,
                        })
                      }
                      title={t(
                        "在畫布左上角展開完整運鏡卡表（含 60fps 動態預覽）",
                        "Open full Camera Card Table with 60fps previews"
                      )}
                      className="chamfer-sm inline-flex items-center gap-1 border border-gold-border/70 bg-obsidian px-2 py-0.5 text-[10px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors shrink-0"
                    >
                      <Table2 className="h-3 w-3" />
                      {t("開卡表", "Deck")}
                    </button>
                  </div>
                  {promptCamTableOpen && (
                    <div className="divide-y divide-stroke/70 border-t border-stroke/80 max-h-60 overflow-y-auto">
                      {linkedCams.map((cam, idx) => {
                        const preset = allCams.find(
                          (c) => c.id === cam.data.cameraStyleId
                        );
                        const styleName = pickUiText(
                          isEn,
                          preset?.name || cam.data.cameraStyleId,
                          preset?.enName
                        );
                        const isPending = Boolean(cam.data.pendingPromptSync);
                        const shotTag =
                          cam.data.shotNumber ||
                          cam.data.usedByShots?.[0] ||
                          `#${idx + 1}`;
                        const moveSummary = isEn
                          ? preset?.enMovePrompt ||
                            preset?.summaryEn ||
                            cam.data.cameraMoveSummary
                          : cam.data.cameraMoveSummary || preset?.physicalMovePrompt;
                        return (
                          <button
                            key={cam.id}
                            type="button"
                            onClick={() => setSelectedNodeId(cam.id)}
                            className={`flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-gold/10 ${
                              isPending ? "bg-amber-500/5" : ""
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono-tech rounded-sm border border-gold-border/50 bg-obsidian px-1 py-0.5 text-[9px] font-bold text-gold-light">
                                  {shotTag}
                                </span>
                                {cam.data.timeRangeLabel && (
                                  <span className="font-mono-tech text-[9px] text-zinc-400">
                                    {cam.data.timeRangeLabel}
                                  </span>
                                )}
                                <span className="truncate text-[11px] font-semibold text-ink">
                                  {styleName}
                                </span>
                                {isPending && (
                                  <span className="font-mono-tech rounded-sm bg-amber-400/20 px-1 py-0.5 text-[9px] font-bold text-amber-200">
                                    {t("待修", "PEND")}
                                  </span>
                                )}
                              </div>
                              {moveSummary && (
                                <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                                  {moveSummary}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 font-mono-tech text-[10px] font-semibold text-gold">
                              {t("修改 →", "Edit →")}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {draft.data.history && draft.data.history.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-400">
                  {t("版本紀錄與前後對比（還原前會自動備份目前版本）", "Version History & Diff (auto-backs up before restore)")}
                </div>
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                  {[...draft.data.history].reverse().map((h) => {
                    const isDiffOpen = diffVersion === h.version;
                    const charDelta = draft.data.content.length - h.content.length;
                    const deltaLabel =
                      charDelta === 0
                        ? t("字數相同", "0Δ")
                        : charDelta > 0
                        ? `+${charDelta} ${t("字", "ch")}`
                        : `${charDelta} ${t("字", "ch")}`;
                    const timeText = (() => {
                      const d = new Date(h.savedAt);
                      return Number.isNaN(d.getTime())
                        ? ""
                        : d.toLocaleString(isEn ? "en-US" : "zh-TW", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          });
                    })();
                    return (
                      <div
                        key={h.version}
                        className="chamfer-sm border border-stroke bg-panel p-2 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="font-mono-tech font-bold text-gold">
                                v{h.version}
                              </span>
                              <span className="text-zinc-300 truncate">{h.author}</span>
                              {timeText && (
                                <span className="font-mono-tech text-[9px] text-zinc-500">
                                  {timeText}
                                </span>
                              )}
                              <span className="font-mono-tech rounded-sm border border-stroke bg-obsidian px-1 py-0.5 text-[9px] text-zinc-400">
                                {deltaLabel}
                              </span>
                            </div>
                            {h.reason && (
                              <div className="text-[10px] font-medium text-gold-light">
                                {h.reason}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setDiffVersion(isDiffOpen ? null : h.version)
                              }
                              className={`chamfer-sm border px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                                isDiffOpen
                                  ? "border-gold bg-gold text-obsidian"
                                  : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border hover:text-gold"
                              }`}
                            >
                              {isDiffOpen ? t("收起", "Hide") : t("對比", "Diff")}
                            </button>
                            <button
                              type="button"
                              disabled={restoringVer !== null}
                              onClick={() => void handleRestorePromptVersion(h.version)}
                              className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-1.5 py-1 text-[10px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian disabled:opacity-40 transition-colors"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {restoringVer === h.version
                                ? t("還原中", "...")
                                : t("還原此版", "Restore")}
                            </button>
                          </div>
                        </div>

                        {h.cameraSnapshot && h.cameraSnapshot.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {h.cameraSnapshot.slice(0, 6).map((snap) => {
                              const camPreset = styleLibrary?.cameraStyles.find(
                                (c) => c.id === snap.cameraStyleId
                              );
                              const camName = pickUiText(
                                isEn,
                                camPreset?.name || snap.cameraStyleId,
                                camPreset?.enName
                              );
                              return (
                                <span
                                  key={`${snap.cameraNodeId}_${snap.cameraStyleId}`}
                                  className="font-mono-tech rounded-sm border border-gold-border/40 bg-obsidian px-1 py-0.5 text-[9px] text-zinc-300"
                                >
                                  {snap.shotNumber || "CAM"}: {camName}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {isDiffOpen && (
                          <PromptInlineDiff
                            oldText={h.content}
                            newText={draft.data.content}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === 6. 06·CAM 分鏡運鏡基準卡節點 === */}
        {draft.type === "camera_motion" && (() => {
          const allCams = styleLibrary?.cameraStyles ?? [];
          const activeCam = allCams.find((c) => c.id === draft.data.cameraStyleId);
          const q = camSearchQuery.trim().toLowerCase();
          const filteredCams = allCams.filter((c) => {
            if (camFilterCat !== "all" && c.category !== camFilterCat) return false;
            if (!q) return true;
            return `${c.name} ${c.enName} ${c.feelingEffect ?? ""} ${c.feelingEffectEn ?? ""} ${c.whenToUse ?? ""} ${c.whenToUseEn ?? ""} ${c.summaryEn ?? ""} ${c.enMovePrompt ?? ""} ${c.focalLengthHint}`
              .toLowerCase()
              .includes(q);
          });
          const catOptions: Array<{ id: "all" | CameraStyleCategory; label: string }> = [
            { id: "all", label: t("全部", "All") },
            { id: "push_pull", label: t("推拉", "Push/Pull") },
            { id: "pan_crane", label: t("平移升降", "Pan/Crane") },
            { id: "angle", label: t("角度", "Angle") },
            { id: "framing", label: t("構圖", "Framing") },
            { id: "tracking", label: t("跟拍環繞", "Track/Orbit") },
            { id: "optical", label: t("光學特寫", "Optical") },
          ];
          const parentEdge = edges.find(
            (e) =>
              e.source === draft.id &&
              (e.targetHandle === "camera_ref" ||
                nodes.some((n) => n.id === e.target && n.type === "prompt"))
          );
          const parentPrompt = parentEdge
            ? nodes.find(
                (n): n is Extract<CanvasNode, { type: "prompt" }> =>
                  n.id === parentEdge.target && n.type === "prompt"
              )
            : undefined;
          return (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 chamfer-sm border border-gold-border/50 bg-obsidian/70 px-2.5 py-1.5">
                {parentPrompt ? (
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(parentPrompt.id)}
                    className="inline-flex min-w-0 items-center gap-1 text-[11px] font-semibold text-gold-light hover:text-gold transition-colors truncate"
                    title={t(
                      `返回所屬提示詞：${parentPrompt.data.label}`,
                      `Back to prompt: ${parentPrompt.data.label}`
                    )}
                  >
                    <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {t(
                        `返回提示詞：${parentPrompt.data.label}`,
                        `Back to Prompt: ${parentPrompt.data.label}`
                      )}
                    </span>
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-400 truncate">
                    {t("獨立運鏡基準卡", "Standalone Camera Card")}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openCameraDeck({
                      promptId: parentPrompt?.id ?? null,
                      pendingOnly: false,
                    })
                  }
                  className="chamfer-sm inline-flex items-center gap-1 border border-gold-border/70 bg-panel px-2 py-0.5 text-[10px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors shrink-0"
                >
                  <Table2 className="h-3 w-3" />
                  {t("運鏡折疊卡表", "Card Table")}
                </button>
              </div>
              <CameraMotionPreview motionType={draft.data.cameraStyleId} active />

              {/* === 運鏡改版標注（通知 Agent 修改提示詞） === */}
              {(() => {
                const baselineId =
                  draft.data.appliedCameraStyleId ||
                  draft.data.changeRequest?.fromCameraStyleId ||
                  draft.data.cameraStyleId;
                const baselineCam = allCams.find((c) => c.id === baselineId);
                const baselineName = pickUiText(
                  isEn,
                  baselineCam?.name || baselineId,
                  baselineCam?.enName
                );
                const selectedName = pickUiText(
                  isEn,
                  activeCam?.name || draft.data.cameraStyleId,
                  activeCam?.enName
                );
                const isStyleChanged = baselineId !== draft.data.cameraStyleId;
                const isPending = Boolean(draft.data.pendingPromptSync);
                return (
                  <div
                    className={`chamfer-sm border p-2.5 space-y-2 ${
                      isPending
                        ? "border-amber-400/80 bg-amber-500/10"
                        : isStyleChanged
                        ? "border-gold bg-gold/10"
                        : "border-stroke bg-panel"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={`font-bold ${
                          isPending ? "text-amber-200" : "text-gold-light"
                        }`}
                      >
                        {isPending
                          ? t("已標注待改提示詞（等待 Agent 處理）", "Pending Prompt Update (Agent Notified)")
                          : t("運鏡改版標注（通知 Agent）", "Flag Camera Change for Agent")}
                      </span>
                      {isPending && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleMarkCameraChange(false)}
                          className="chamfer-sm border border-stroke bg-obsidian px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-amber-300 hover:text-amber-200"
                        >
                          {t("取消標注", "Clear")}
                        </button>
                      )}
                    </div>
                    <div className="rounded-sm border border-stroke/80 bg-obsidian px-2 py-1 text-[10px] text-zinc-300">
                      <span className="text-zinc-500">{t("原基準：", "Was: ")}</span>
                      <span className="font-medium text-zinc-200">{baselineName}</span>
                      <span className="mx-1.5 text-zinc-500">→</span>
                      <span className="text-zinc-500">{t("目前：", "Now: ")}</span>
                      <span
                        className={`font-bold ${
                          isStyleChanged ? "text-amber-200" : "text-gold-light"
                        }`}
                      >
                        {selectedName}
                      </span>
                    </div>
                    <input
                      value={camChangeNote}
                      onChange={(e) => setCamChangeNote(e.target.value)}
                      placeholder={t(
                        "給 Agent 的微調備註（選填），例：推慢一點、保持背影",
                        "Optional note for Agent, e.g. slower push-in, keep back view"
                      )}
                      className="w-full rounded-sm border border-stroke bg-obsidian px-2 py-1.5 text-base sm:text-[11px] text-ink focus:border-gold focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleMarkCameraChange(true)}
                      className={`chamfer-sm w-full px-3 py-2 text-xs font-bold transition-colors disabled:opacity-40 ${
                        isPending
                          ? "border border-amber-400 bg-amber-500/20 text-amber-100 hover:bg-amber-400 hover:text-obsidian"
                          : "bg-gold text-obsidian hover:bg-gold-light"
                      }`}
                    >
                      {isPending
                        ? t("更新待改備註", "Update Change Note")
                        : t("標注待改提示詞（通知 Agent）", "Mark Pending Update (Notify Agent)")}
                    </button>
                    {isPending && (
                      <div className="text-[10px] leading-snug text-amber-100/80">
                        {t(
                          "標注完成後，回 Antigravity / Hermes 說「我修改了這一集的運鏡，請查看」即可自動改寫並保留前一版本。",
                          "Done! Tell Antigravity / Hermes to review this episode's camera change; previous version is saved automatically."
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* === 套用分鏡歸屬（可勾選多個分鏡共用同一張卡） === */}
              {(() => {
                const linkedEdge = edges.find((e) => e.source === draft.id);
                const linkedPrompt = linkedEdge
                  ? nodes.find((n) => n.id === linkedEdge.target && n.type === "prompt")
                  : undefined;
                const parsedShots =
                  linkedPrompt?.type === "prompt"
                    ? parsePromptShotSegments(linkedPrompt.data.content || "").segments
                    : [];
                const shotOptions = parsedShots.map(
                  (s) => `${s.shotNumber} (${s.timeRangeLabel})`
                );
                const currentUsed = draft.data.usedByShots ?? [];
                const toggleUsedShot = (tag: string) => {
                  const exists = currentUsed.includes(tag);
                  const nextUsed = exists
                    ? currentUsed.filter((x) => x !== tag)
                    : [...currentUsed, tag];
                  setDraft({
                    ...draft,
                    data: { ...draft.data, usedByShots: nextUsed },
                  });
                };
                const addCustomTag = () => {
                  const clean = customShotTag.trim();
                  if (!clean || currentUsed.includes(clean)) return;
                  setDraft({
                    ...draft,
                    data: { ...draft.data, usedByShots: [...currentUsed, clean] },
                  });
                  setCustomShotTag("");
                };
                return (
                  <div className="chamfer-sm border border-stroke bg-panel p-2.5 space-y-1.5">
                    <div className="text-[11px] font-semibold text-zinc-300">
                      {t("套用分鏡歸屬（可多選）", "Assigned Shots (Multi-select)")}
                    </div>
                    {shotOptions.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {shotOptions.map((opt) => {
                          const checked = currentUsed.includes(opt);
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => toggleUsedShot(opt)}
                              className={`chamfer-sm border px-1.5 py-0.5 font-mono-tech text-[10px] transition-colors ${
                                checked
                                  ? "border-gold bg-gold text-obsidian font-bold"
                                  : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border"
                              }`}
                            >
                              {checked ? "✓ " : ""}
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {currentUsed.filter((x) => !shotOptions.includes(x)).length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {currentUsed
                          .filter((x) => !shotOptions.includes(x))
                          .map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => toggleUsedShot(tag)}
                              className="chamfer-sm border border-gold bg-gold/20 px-1.5 py-0.5 font-mono-tech text-[10px] text-gold-light"
                            >
                              {tag} ×
                            </button>
                          ))}
                      </div>
                    )}
                    <div className="flex items-center gap-1">
                      <input
                        value={customShotTag}
                        onChange={(e) => setCustomShotTag(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCustomTag();
                          }
                        }}
                        placeholder={t("手動新增，如 SH04 (14-19s)", "Add tag, e.g. SH04 (14-19s)")}
                        className="flex-1 rounded-sm border border-stroke bg-obsidian px-2 py-1 text-base sm:text-[10px] text-ink focus:border-gold focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addCustomTag}
                        className="chamfer-sm border border-gold-border bg-obsidian px-2 py-1 text-[10px] font-semibold text-gold hover:bg-gold hover:text-obsidian"
                      >
                        {t("加入", "Add")}
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="chamfer-sm border border-gold-border/70 bg-obsidian p-2.5 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-ink">
                    {pickUiText(
                      isEn,
                      activeCam?.name || draft.data.cameraStyleId,
                      activeCam?.enName
                    )}
                  </span>
                  <span className="font-mono-tech text-[10px] text-gold">
                    {formatFocalLengthHint(
                      activeCam?.focalLengthHint || draft.data.focalLengthHint,
                      isEn
                    )}
                  </span>
                </div>
                {(activeCam?.feelingEffect || draft.data.feelingEffect) && (
                  <div className="text-gold-light font-semibold">
                    {t("體感：", "Feel: ")}
                    {isEn
                      ? draft.data.feelingEffect &&
                        draft.data.feelingEffect !== activeCam?.feelingEffect
                        ? draft.data.feelingEffect
                        : activeCam?.feelingEffectEn ||
                          activeCam?.feelingEffect ||
                          draft.data.feelingEffect
                      : activeCam?.feelingEffect || draft.data.feelingEffect}
                  </div>
                )}
                {activeCam?.whenToUse && (
                  <div className="text-zinc-300 leading-relaxed">
                    <span className="text-zinc-500">{t("何時用：", "When: ")}</span>
                    {pickUiText(isEn, activeCam.whenToUse, activeCam.whenToUseEn)}
                  </div>
                )}
                {activeCam?.physicalMovePrompt && (
                  <div className="text-zinc-400 leading-relaxed">
                    <span className="text-zinc-500">{t("畫面怎麼動：", "Motion: ")}</span>
                    {pickUiText(isEn, activeCam.physicalMovePrompt, activeCam.enMovePrompt)}
                  </div>
                )}
                {activeCam?.blockingTip && (
                  <div className="text-[10px] text-gold/90 pt-0.5">
                    {t("💡 小提醒：", "Tip: ")}
                    {pickUiText(isEn, activeCam.blockingTip, activeCam.blockingTipEn)}
                  </div>
                )}
              </div>

              <div className="rounded-sm border border-stroke bg-panel/60 px-2.5 py-2 text-[10px] leading-relaxed text-zinc-400">
                {t(
                  "此卡為純視覺參考（零扣費），生片時不會重複塞進提示詞；若你切換成別種運鏡，請記得同步微調對應提示詞內該分鏡的描述。",
                  "Visual reference only ($0, never duplicated into prompts). If you switch camera motion, remember to update the matching shot line in the prompt."
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] text-zinc-400">{t("鏡號", "Shot")}</span>
                  <input
                    value={draft.data.shotNumber ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        data: { ...draft.data, shotNumber: e.target.value },
                      })
                    }
                    className="w-full rounded-sm border border-stroke bg-obsidian px-2 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-zinc-400">{t("時間段", "Time")}</span>
                  <input
                    value={draft.data.timeRangeLabel ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        data: { ...draft.data, timeRangeLabel: e.target.value },
                      })
                    }
                    className="w-full rounded-sm border border-stroke bg-obsidian px-2 py-1.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-zinc-400">{t("景別", "Size")}</span>
                  <input
                    value={draft.data.shotSize ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        data: { ...draft.data, shotSize: e.target.value },
                      })
                    }
                    className="w-full rounded-sm border border-stroke bg-obsidian px-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[10px] text-zinc-400">
                  {t("本鏡運鏡白話說明", "Shot Camera Note")}
                </span>
                <textarea
                  rows={2}
                  value={draft.data.cameraMoveSummary}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: { ...draft.data, cameraMoveSummary: e.target.value },
                    })
                  }
                  className="w-full rounded-sm border border-stroke bg-obsidian p-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
              </label>

              <div className="space-y-1.5 border-t border-stroke pt-2.5">
                <div className="text-[11px] font-semibold text-gold-light">
                  {t("切換 32 種標準運鏡基準卡", "Switch Standard Camera Card (32)")}
                </div>
                <div className="flex flex-wrap gap-1">
                  {catOptions.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCamFilterCat(cat.id)}
                      className={`chamfer-sm border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        camFilterCat === cat.id
                          ? "border-gold bg-gold text-obsidian"
                          : "border-stroke bg-panel text-zinc-300 hover:border-gold-border hover:text-gold"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    value={camSearchQuery}
                    onChange={(e) => setCamSearchQuery(e.target.value)}
                    placeholder={t("搜名稱、體感、焦段…", "Search name, mood, lens...")}
                    className="w-full rounded-sm border border-stroke bg-obsidian pl-7 pr-2 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                  />
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-0.5">
                  {filteredCams.map((cam) => {
                    const isActive = cam.id === draft.data.cameraStyleId;
                    return (
                      <button
                        key={cam.id}
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            data: {
                              ...draft.data,
                              cameraStyleId: cam.motionType,
                              appliedCameraStyleId:
                                draft.data.appliedCameraStyleId ||
                                draft.data.changeRequest?.fromCameraStyleId ||
                                draft.data.cameraStyleId,
                              changeRequest:
                                draft.data.pendingPromptSync && draft.data.changeRequest
                                  ? {
                                      ...draft.data.changeRequest,
                                      toCameraStyleId: cam.motionType,
                                    }
                                  : draft.data.changeRequest,
                              label: `${draft.data.shotNumber || "SH01"} · ${pickUiText(isEn, cam.name, cam.enName)}`,
                              feelingEffect: cam.feelingEffect,
                              focalLengthHint: cam.focalLengthHint,
                              cameraMoveSummary: cam.physicalMovePrompt,
                              autoMatched: false,
                            },
                          })
                        }
                        className={`chamfer-sm w-full border p-2 text-left transition-colors ${
                          isActive
                            ? "border-gold bg-gold/15"
                            : "border-stroke bg-panel hover:border-gold-border"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <span className="font-bold text-ink truncate">
                            {pickUiText(isEn, cam.name, cam.enName)}
                          </span>
                          <span className="font-mono-tech text-[9px] text-gold shrink-0">
                            {formatFocalLengthHint(cam.focalLengthHint, isEn)}
                          </span>
                        </div>
                        {cam.feelingEffect && (
                          <div className="text-[10px] text-gold-light truncate">
                            {pickUiText(isEn, cam.feelingEffect, cam.feelingEffectEn)}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* === 3. 生圖 / 影片生成節點 === */}
        {(draft.type === "image_gen" || draft.type === "video_gen") && (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">
                {t("外部預設模型 (presets.json)", "Model Preset (presets.json)")}
              </span>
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
                    {getPresetDisplayName(p, isEn)} {p.enabled === false ? "[Phase 3]" : ""}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("畫幅比例", "Aspect Ratio")}
                </span>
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
                  <option value="21:9">{t("21:9 電影寬銀幕", "21:9 CinemaScope")}</option>
                  <option value="16:9">{t("16:9 橫式", "16:9 Landscape")}</option>
                  <option value="9:16">{t("9:16 直式短劇", "9:16 Vertical")}</option>
                  <option value="1:1">{t("1:1 方形", "1:1 Square")}</option>
                  <option value="adaptive">{t("adaptive（跟隨首幀）", "adaptive (Match 1st frame)")}</option>
                </select>
              </label>

              {draft.type === "video_gen" && (
                <>
                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      {t("解析度（建議先 480p）", "Resolution (480p draft first)")}
                    </span>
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
                            {r === "480p"
                              ? t("480p 初稿驗收", "480p Draft QA")
                              : r === "720p"
                              ? t("720p 正式母帶", "720p Master")
                              : r}
                          </option>
                        )
                      )}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-zinc-400">
                      {t("時長", "Duration")}
                    </span>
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
                    {t("原生音畫同步", "Native Audio")}
                  </label>
                </>
              )}
            </div>

            {draft.type === "image_gen" && activePreset?.supportedResolutions && (
              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">
                  {t("生圖解析度", "Image Resolution")}
                </span>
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
                {t("試算報價", "Quote")}
              </button>
              <button
                disabled={busy}
                onClick={handleRun}
                className="chamfer-sm inline-flex items-center justify-center gap-1.5 bg-gold py-2 font-semibold text-obsidian hover:bg-gold-light transition-colors duration-100 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                {health?.providerMode === "live"
                  ? t("正式扣費執行", "Run (LIVE)")
                  : t("模擬執行", "Run (MOCK)")}
              </button>
            </div>

            {quote && (
              <div className="chamfer-card border border-gold-border bg-gold/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-200">
                    {quote.pricingSource === "renoise_estimate_api"
                      ? t("Renoise 官方即時試算", "Renoise Live Estimate")
                      : quote.pricingSource === "venice_quote_api"
                      ? t("Venice 即時官方報價", "Venice Live Quote")
                      : t("Dry-Run 試算結果", "Dry-Run Estimate")}
                  </span>
                  <span className="font-mono-tech font-bold text-gold">
                    {quote.provider === "renoise" && typeof quote.estimatedCredits === "number"
                      ? `${quote.estimatedCredits} ${t("積分", "pts")}`
                      : `$${quote.estimatedUsd.toFixed(4)} USD`}
                  </span>
                </div>
                {typeof quote.balanceCredits === "number" && (
                  <div className="font-mono-tech text-[10px] text-ink">
                    {t(
                      `目前 Renoise 餘額：${quote.balanceCredits.toLocaleString()} 積分`,
                      `Renoise Balance: ${quote.balanceCredits.toLocaleString()} pts`
                    )}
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
                  <span>
                    {t("最近任務：", "Latest job: ")}
                    {latestNodeJob.jobId}
                  </span>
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
                {t("尚無任何生成版本", "No generated takes yet")}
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
                        {take.takeId}{" "}
                        {isSelected ? t("★ 定選", "★ Selected") : t("（設為主版本）", "(Set as Active)")}
                      </button>
                      <span className="font-mono-tech text-[10px] text-zinc-400">
                        {take.resolution || ""} {take.durationSec ? `· ${take.durationSec}s` : ""}
                        {typeof take.costCredits === "number"
                          ? ` · ${take.costCredits} ${t("積分", "pts")}`
                          : ""}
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
                            t("主畫布", "Main Canvas"),
                          nodeId: draft.id,
                          nodeLabel: draft.data.label,
                          originMeta: draft.data.originMeta,
                          take,
                        })
                      }
                      className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-gold/15 py-1.5 text-[11px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors duration-100"
                    >
                      <Clapperboard className="h-3.5 w-3.5" />
                      {t(
                        "🎬 21:9 審片室（微步慢放／六關回灌）",
                        "🎬 21:9 Review Room (Frame-step / 6-Gate QA)"
                      )}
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
                        {t("複製路徑", "Copy Path")}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => handlePromote(take.takeId)}
                        className="chamfer-sm flex-1 inline-flex items-center justify-center gap-1 bg-gold py-1.5 text-[11px] font-semibold text-obsidian hover:bg-gold-light transition-colors duration-100 disabled:opacity-40"
                      >
                        <Award className="h-3 w-3" />
                        {t("晉升至 04_成品母帶", "Promote to Master")}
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
            {t("雙平台餘額遙測", "Provider Balances")}
          </span>
          <button
            type="button"
            onClick={() => setPlatformsModalOpen(true)}
            className="font-mono-tech text-[10px] text-gold hover:text-gold-light hover:underline"
          >
            {t("詳細儀表 →", "Details →")}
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
                    : t("已連線", "Connected")
                  : t("未設定", "Not Set")}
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
              centerText={renoiseConnected ? t("積分", "PTS") : "OFF"}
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
                    ? formatCompactCredits(renoiseBalance, isEn)
                    : t("已授權", "Connected")
                  : t("未連結", "Unlinked")}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* 底部儲存鍵 */}
      <div className="border-t border-stroke bg-surface p-3">
        <button
          type="button"
          disabled={saving || camAutoBusy}
          onClick={() => void saveDraft()}
          className="chamfer-sm flex w-full items-center justify-center gap-1.5 bg-gold py-2 text-xs font-semibold text-obsidian hover:bg-gold-light disabled:opacity-50 transition-colors duration-100"
        >
          <Save className="h-3.5 w-3.5" />
          {saving
            ? t("儲存中…", "Saving...")
            : t("儲存變更（樂觀鎖防互蓋）", "Save Changes (Optimistic Lock)")}
        </button>
      </div>
    </div>

    {/* 提示詞全視窗放大查看與編輯器（Portal 掛載至 body，手機／桌機皆不被導覽列遮擋） */}
    {promptModalOpen && draft.type === "prompt" && typeof document !== "undefined"
      ? createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-sm p-2 sm:p-5"
            onClick={() => setPromptModalOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="chamfer-card gold-border-glow flex h-[90dvh] w-[96vw] max-w-5xl flex-col border border-gold-border bg-surface shadow-2xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke bg-obsidian/80 px-4 sm:px-5 py-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-tech rounded-sm bg-gold px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-obsidian shrink-0">
                    02·PRM
                  </span>
                  <div className="truncate text-sm font-bold text-ink">
                    {draft.data.label || t("提示詞編輯器", "Prompt Editor")}
                  </div>
                  <span className="hidden sm:inline font-mono-tech text-[11px] text-gold-light shrink-0">
                    · {draft.data.content.length.toLocaleString()} {t("字", "chars")} /{" "}
                    {draft.data.content ? draft.data.content.split(/\r?\n/).length : 0}{" "}
                    {t("行", "lines")}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(draft.data.content);
                      pushToast("info", t("已複製完整提示詞", "Prompt copied"));
                    }}
                    className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-1.5 text-xs text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {t("複製全文", "Copy")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptModalOpen(false)}
                    title={t("收合視窗 (Esc)", "Close (Esc)")}
                    aria-label={t("關閉大視窗編輯器", "Close prompt editor")}
                    className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex flex-1 min-h-0 flex-col p-3 sm:p-5 gap-3">
                <textarea
                  autoFocus
                  value={draft.data.content}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      data: { ...draft.data, content: e.target.value },
                    })
                  }
                  placeholder={t(
                    "輸入或修改原樣提示詞正文...",
                    "View or edit verbatim prompt..."
                  )}
                  className="flex-1 w-full min-h-0 resize-none rounded-sm border border-gold-border/70 bg-obsidian p-4 sm:p-5 text-base sm:text-[15px] leading-7 text-ink focus:border-gold focus:outline-none"
                />

                {draft.data.history && draft.data.history.length > 0 && (
                  <details className="border border-stroke bg-panel/70 px-3 py-2 text-xs shrink-0">
                    <summary className="cursor-pointer font-semibold text-zinc-300 hover:text-gold">
                      {t("版本紀錄", "Revision History")} ({draft.data.history.length})
                    </summary>
                    <div className="mt-2 max-h-28 space-y-1 overflow-y-auto">
                      {[...draft.data.history].reverse().map((h) => (
                        <button
                          key={h.version}
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              data: { ...draft.data, content: h.content },
                            })
                          }
                          className="chamfer-sm flex w-full items-center justify-between border border-stroke bg-obsidian px-2.5 py-1.5 text-left hover:border-gold transition-colors"
                        >
                          <span className="truncate text-[11px] text-zinc-300">
                            <span className="font-mono-tech text-gold-light">
                              v{h.version}
                            </span>{" "}
                            ({h.author})
                            {t("：", ": ")}
                            {h.content.slice(0, 60)}...
                          </span>
                          <RotateCcw className="h-3 w-3 shrink-0 text-gold" />
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke bg-obsidian/70 px-4 sm:px-5 py-3 shrink-0">
                <span className="text-[11px] text-zinc-400">
                  {t(
                    "原樣保留絕不自動改寫 · Ctrl+S 快速儲存 · Esc 收合視窗",
                    "Verbatim prompt · Ctrl+S to save · Esc to close"
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPromptModalOpen(false)}
                    className="chamfer-sm border border-stroke bg-panel px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-gold-border hover:text-gold transition-colors"
                  >
                    {t("收合視窗", "Done")}
                  </button>
                  <button
                    type="button"
                    disabled={saving || camAutoBusy}
                    onClick={async () => {
                      const ok = await saveDraft();
                      if (ok) setPromptModalOpen(false);
                    }}
                    className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-50 transition-colors"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving
                      ? t("儲存中…", "Saving...")
                      : t("儲存變更並收合", "Save & Close")}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null}
    </>
  );
}
