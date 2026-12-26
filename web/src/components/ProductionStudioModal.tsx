import React from "react";
import type {
  AssemblyResolution,
  AssemblyTransition,
  CompositeQuoteResponse,
  CompositeResultRecord,
  CompositeSourceSlot,
  EpisodeAssemblyRecord,
  ImageAspectRatio,
  RenoiseSubjectItem,
  RenoiseSubjectKind,
} from "@studio/shared";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calculator,
  Check,
  Clapperboard,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Package,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
  ZoomIn,
} from "lucide-react";
import { api, type PipelineTakeItem } from "../api";
import { useI18n } from "../i18n";
import { useIdeaStore } from "../ideaStore";
import { useStudioStore } from "../store";

const ASPECT_RATIOS: ImageAspectRatio[] = [
  "21:9",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "1:1",
];

const COMPOSITE_TEMPLATES: Array<{ label: string; prompt: string }> = [
  {
    label: "角色持握招牌道具定妝",
    prompt:
      "將角色全身與指定招牌道具自然合圖為同一張高清定妝參考圖，角色神情沉靜堅定、自然手持道具且手指結構完整清晰，服飾材質與光影方向完全統一，背景簡潔低干擾，保留真實皮膚與布料細節，零文字水印。",
  },
  {
    label: "多視角換裝合圖",
    prompt:
      "嚴格鎖定主角色臉部五官、髮型與體態，完整換上目標參考服裝並保持自然垂墜褶皺與寫實布料質感，呈現電影級三點自然光定妝半身／全身圖，零文字水印。",
  },
  {
    label: "純素白底道具鎖定",
    prompt:
      "將目標關鍵道具與細節配件整理為單一純素淺灰／白底工業級三視定型資產圖，金屬磨損、木紋與刻痕清晰銳利，無多餘雜物陰影，零文字水印。",
  },
];

const SLOT_ROLE_LABELS: Record<CompositeSourceSlot["slotRole"], string> = {
  character: "主角色",
  costume: "服裝",
  prop: "招牌道具",
  scene: "場景",
};

interface TimelineClipItem {
  uid: string;
  nodeId: string;
  takeId: string;
  episodeId: string;
  episodeName: string;
  label: string;
  durationSec: number;
  thumbUrl?: string;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 黑金製片工坊大彈窗（ProductionStudioModal）
 * - Tab 1：角色＋道具合圖減負（Renoise 角色/產品庫 × 本機專案庫，兩段防呆報價＋雙向回寫）
 * - Tab 2：完整單集串片匯出 MP4（本機 FFmpeg 零扣費，支援排序、三種轉場與即時預覽下載）
 */
export function ProductionStudioModal() {
  const {
    productionModalOpen,
    productionModalTab,
    setProductionModalOpen,
    currentProjectId,
    currentEpisodeId,
    episodes,
    manifest,
    renoiseStatus,
    setPlatformsModalOpen,
    refreshProject,
    pushToast,
  } = useStudioStore();
  const { openLightbox, openReviewRoom } = useIdeaStore();

  // === Tab 1: 雙庫合圖減負狀態 ===
  const [libSource, setLibSource] = React.useState<"character" | "product" | "vps">("character");
  const [libQuery, setLibQuery] = React.useState("");
  const [renoiseSubjects, setRenoiseSubjects] = React.useState<RenoiseSubjectItem[]>([]);
  const [loadingSubjects, setLoadingSubjects] = React.useState(false);
  const [failedThumbs, setFailedThumbs] = React.useState<Record<string, boolean>>({});
  const [uploadingLocal, setUploadingLocal] = React.useState(false);

  const [slots, setSlots] = React.useState<CompositeSourceSlot[]>([]);
  const [compAspectRatio, setCompAspectRatio] = React.useState<ImageAspectRatio>("3:4");
  const [compProvider, setCompProvider] = React.useState<"renoise" | "venice">("renoise");
  const [compResolution, setCompResolution] = React.useState<"1k" | "2k">("1k");
  const [compPrompt, setCompPrompt] = React.useState(COMPOSITE_TEMPLATES[0].prompt);
  const [outputName, setOutputName] = React.useState("角色持道具定妝");
  const [saveAssetRole, setSaveAssetRole] = React.useState<"character" | "prop" | "scene">(
    "character"
  );
  const [addToCanvas, setAddToCanvas] = React.useState(true);
  const [renoiseSubjectAction, setRenoiseSubjectAction] = React.useState<
    "none" | "create" | "append_photos"
  >("none");
  const [renoiseSubjectKind, setRenoiseSubjectKind] =
    React.useState<RenoiseSubjectKind>("character");
  const [renoiseSubjectRef, setRenoiseSubjectRef] = React.useState("");
  const [renoiseSubjectDesc, setRenoiseSubjectDesc] = React.useState("");

  const [compQuote, setCompQuote] = React.useState<CompositeQuoteResponse | null>(null);
  const [quotingComp, setQuotingComp] = React.useState(false);
  const [runningComp, setRunningComp] = React.useState(false);
  const [composites, setComposites] = React.useState<CompositeResultRecord[]>([]);
  const [loadingComposites, setLoadingComposites] = React.useState(false);

  // === Tab 2: 單集 FFmpeg 串片狀態 ===
  const [takesScope, setTakesScope] = React.useState<"episode" | "all">("episode");
  const [videoTakes, setVideoTakes] = React.useState<PipelineTakeItem[]>([]);
  const [loadingTakes, setLoadingTakes] = React.useState(false);
  const [timelineClips, setTimelineClips] = React.useState<TimelineClipItem[]>([]);
  const [assemblyTitle, setAssemblyTitle] = React.useState("");
  const [transition, setTransition] = React.useState<AssemblyTransition>("hard_cut");
  const [transitionSec, setTransitionSec] = React.useState<number>(0.35);
  const [targetAspectRatio, setTargetAspectRatio] = React.useState<
    "match_first" | "21:9" | "16:9" | "9:16"
  >("match_first");
  const [targetResolution, setTargetResolution] =
    React.useState<AssemblyResolution>("match_first");
  const [assembling, setAssembling] = React.useState(false);
  const [assemblies, setAssemblies] = React.useState<EpisodeAssemblyRecord[]>([]);
  const [loadingAssemblies, setLoadingAssemblies] = React.useState(false);
  const [playingAssemblyId, setPlayingAssemblyId] = React.useState<string | null>(null);
  const [confirmDeleteAssemblyId, setConfirmDeleteAssemblyId] = React.useState<string | null>(null);
  const [deletingAssemblyId, setDeletingAssemblyId] = React.useState<string | null>(null);
  const { t } = useI18n();

  const activeEpisodeName = React.useMemo(
    () => episodes.find((e) => e.episodeId === currentEpisodeId)?.name || "主畫布",
    [episodes, currentEpisodeId]
  );

  // 開啟視窗時初始化預設標題與載入資料
  React.useEffect(() => {
    if (!productionModalOpen || !currentProjectId) return;
    if (!assemblyTitle.trim()) {
      setAssemblyTitle(`${activeEpisodeName}_完整成片`);
    }
  }, [productionModalOpen, currentProjectId, activeEpisodeName, assemblyTitle]);

  React.useEffect(() => {
    if (!productionModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (useIdeaStore.getState().lightboxImage) return;
        e.preventDefault();
        setProductionModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [productionModalOpen, setProductionModalOpen]);

  const loadSubjects = React.useCallback(async () => {
    if (libSource === "vps") return;
    setLoadingSubjects(true);
    try {
      const res = await api.listRenoiseSubjects({
        kind: libSource,
        query: libQuery.trim() || undefined,
        limit: 20,
      });
      setRenoiseSubjects(res.items);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
      setRenoiseSubjects([]);
    } finally {
      setLoadingSubjects(false);
    }
  }, [libSource, libQuery, pushToast]);

  const loadComposites = React.useCallback(async () => {
    if (!currentProjectId) return;
    setLoadingComposites(true);
    try {
      const res = await api.listComposites(currentProjectId);
      setComposites(res.composites);
    } catch {
      setComposites([]);
    } finally {
      setLoadingComposites(false);
    }
  }, [currentProjectId]);

  const loadVideoTakes = React.useCallback(async () => {
    if (!currentProjectId) return;
    setLoadingTakes(true);
    try {
      const scope = takesScope === "all" ? "all" : currentEpisodeId;
      const res = await api.listProjectTakes(currentProjectId, scope);
      setVideoTakes(res.takes.filter((t) => t.take.mediaType === "video"));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
      setVideoTakes([]);
    } finally {
      setLoadingTakes(false);
    }
  }, [currentProjectId, currentEpisodeId, takesScope, pushToast]);

  const loadAssemblies = React.useCallback(async () => {
    if (!currentProjectId) return;
    setLoadingAssemblies(true);
    try {
      const res = await api.listAssemblies(currentProjectId);
      setAssemblies(res.assemblies);
    } catch {
      setAssemblies([]);
    } finally {
      setLoadingAssemblies(false);
    }
  }, [currentProjectId]);

  React.useEffect(() => {
    if (!productionModalOpen || !currentProjectId) return;
    if (productionModalTab === "composite") {
      void loadComposites();
    } else {
      void loadVideoTakes();
      void loadAssemblies();
    }
  }, [
    productionModalOpen,
    productionModalTab,
    currentProjectId,
    loadComposites,
    loadVideoTakes,
    loadAssemblies,
  ]);

  // Renoise 角色／產品庫載入與搜尋防抖（避免輸入時逐字觸發遠端請求）
  React.useEffect(() => {
    if (!productionModalOpen || !currentProjectId || productionModalTab !== "composite") return;
    if (libSource === "vps") return;
    const delayMs = libQuery.trim() ? 320 : 0;
    const timer = window.setTimeout(() => {
      void loadSubjects();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    productionModalOpen,
    productionModalTab,
    currentProjectId,
    libSource,
    libQuery,
    loadSubjects,
  ]);

  const vpsImageAssets = React.useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    return (manifest?.assets ?? []).filter((a) => {
      if (a.mediaType !== "image") return false;
      if (!q) return true;
      return `${a.label} ${a.assetCode || ""} ${a.assetRole}`.toLowerCase().includes(q);
    });
  }, [manifest, libQuery]);

  const totalTimelineSec = React.useMemo(
    () => timelineClips.reduce((acc, c) => acc + (c.durationSec || 0), 0),
    [timelineClips]
  );

  if (!productionModalOpen || !currentProjectId) return null;

  const addSlot = (slot: CompositeSourceSlot) => {
    if (slots.length >= 4) {
      pushToast("warn", "合圖最多支援 4 個素材槽位，請先移除其中一槽");
      return;
    }
    setSlots((prev) => [...prev, slot]);
    setCompQuote(null);
  };

  const handleUploadLocalAsset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLocal(true);
    try {
      const fd = new FormData();
      fd.append("assetRole", "prop");
      fd.append("addToCanvas", "false");
      fd.append("file", file);
      await api.uploadAsset(currentProjectId, fd);
      await refreshProject(currentProjectId, true);
      setLibSource("vps");
      pushToast(
        "success",
        t(
          `已上傳圖片「${file.name}」至本機專案資產庫！`,
          `Uploaded "${file.name}" to your local project library!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingLocal(false);
      e.target.value = "";
    }
  };

  const handleQuoteComposite = async () => {
    if (slots.length === 0) {
      pushToast("warn", "請先從左側雙庫加入 1–4 張角色或道具素材");
      return;
    }
    if (!compPrompt.trim()) {
      pushToast("warn", "請填寫或點選合圖指令提示詞");
      return;
    }
    setQuotingComp(true);
    try {
      const q = await api.quoteComposite(currentProjectId, {
        slots,
        aspectRatio: compAspectRatio,
        provider: compProvider,
        resolution: compResolution,
        prompt: compPrompt.trim(),
      });
      setCompQuote(q);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setQuotingComp(false);
    }
  };

  const handleRunComposite = async () => {
    if (!compQuote || runningComp) return;
    if (renoiseSubjectAction === "append_photos" && !renoiseSubjectRef.trim()) {
      pushToast("warn", "追加附圖至既有 Renoise 項目時，請選擇目標項目 ref");
      return;
    }
    setRunningComp(true);
    try {
      const res = await api.runComposite(currentProjectId, {
        slots,
        aspectRatio: compAspectRatio,
        provider: compProvider,
        resolution: compResolution,
        prompt: compPrompt.trim(),
        outputName: outputName.trim() || "合圖角色定妝",
        saveAssetRole,
        addToCanvas,
        episodeId: currentEpisodeId,
        renoiseSubjectAction,
        renoiseSubjectKind,
        renoiseSubjectRef:
          renoiseSubjectAction === "append_photos" ? renoiseSubjectRef.trim() : undefined,
        renoiseSubjectDescription:
          renoiseSubjectAction === "create" ? renoiseSubjectDesc.trim() || undefined : undefined,
      });
      setCompQuote(null);
      await Promise.all([loadComposites(), refreshProject(currentProjectId, true)]);
      pushToast(
        "success",
        t(
          `角色道具合圖完成！「${res.composite.outputName}」（${res.composite.assetCode}）已入庫${
            res.composite.canvasNodeId ? "並鋪上本集畫布" : ""
          }${res.composite.renoiseSubjectRef ? ` · 已同步 ${res.composite.renoiseSubjectRef}` : ""}！`,
          `Composite ready: "${res.composite.outputName}" (${res.composite.assetCode}) saved${
            res.composite.canvasNodeId ? " & placed on canvas" : ""
          }${res.composite.renoiseSubjectRef ? ` · synced ${res.composite.renoiseSubjectRef}` : ""}!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRunningComp(false);
    }
  };

  const appendTakeToTimeline = (item: PipelineTakeItem) => {
    if (timelineClips.length >= 40) {
      pushToast("warn", "單次串片上限為 40 段影片");
      return;
    }
    setTimelineClips((prev) => [
      ...prev,
      {
        uid: `${item.nodeId}_${item.take.takeId}_${Date.now().toString(36)}_${prev.length}`,
        nodeId: item.nodeId,
        takeId: item.take.takeId,
        episodeId: item.episodeId,
        episodeName: item.episodeName,
        label: `${item.nodeLabel} · ${item.take.takeId}`,
        durationSec: item.take.durationSec ?? 0,
        thumbUrl: item.take.thumbUrl,
      },
    ]);
  };

  const moveTimelineClip = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= timelineClips.length) return;
    setTimelineClips((prev) => {
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[target];
      next[target] = temp;
      return next;
    });
  };

  const handleAssembleEpisode = async () => {
    if (timelineClips.length === 0 || assembling) return;
    setAssembling(true);
    try {
      const created = await api.assembleEpisodeVideo(currentProjectId, {
        title: assemblyTitle.trim() || `${activeEpisodeName}_完整成片`,
        episodeId: currentEpisodeId,
        clips: timelineClips.map((c) => ({
          nodeId: c.nodeId,
          takeId: c.takeId,
          episodeId: c.episodeId,
          label: c.label,
        })),
        transition,
        transitionSec: Number(transitionSec) || 0.35,
        targetAspectRatio,
        targetResolution,
      });
      await loadAssemblies();
      setPlayingAssemblyId(created.assemblyId);
      pushToast(
        "success",
        t(
          `單集串片匯出完成！「${created.title}」（${created.clipCount} 段 · ${created.totalDurationSec.toFixed(
            1
          )}s）已儲存至 04_成品母帶/assemblies/`,
          `Episode MP4 exported: "${created.title}" (${created.clipCount} clips · ${created.totalDurationSec.toFixed(
            1
          )}s) saved to 04_成品母帶/assemblies/`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setAssembling(false);
    }
  };

  const handleDeleteAssembly = async (assemblyId: string) => {
    setDeletingAssemblyId(assemblyId);
    try {
      const res = await api.deleteAssembly(currentProjectId, assemblyId);
      setAssemblies(res.assemblies);
      setConfirmDeleteAssemblyId(null);
      if (playingAssemblyId === assemblyId) setPlayingAssemblyId(null);
      pushToast("info", "已刪除該匯出成片紀錄");
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingAssemblyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm"
      onClick={() => setProductionModalOpen(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="chamfer-card gold-border-glow flex h-[94dvh] sm:h-[92dvh] w-full max-w-7xl flex-col border border-gold-border bg-surface shadow-2xl overflow-hidden"
      >
        {/* 頂部主標題 */}
        <header className="flex items-center justify-between gap-2 border-b border-stroke bg-obsidian/80 px-4 py-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="chamfer-sm flex h-8 w-8 items-center justify-center border border-gold-border bg-gold/15 text-gold shrink-0">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm sm:text-base font-bold text-ink">
                {t(
                  "製片工坊｜角色道具合圖 ＆ 完整單集串片匯出",
                  "Production Studio | Character/Prop Composite & Episode Export"
                )}
              </h2>
              <p className="truncate text-[11px] text-zinc-400">
                {t(
                  "混選雲端角色庫與本機素材定妝合圖 · 本機免費單集串片匯出 MP4",
                  "Combine cloud & local character/prop assets · Free local episode MP4 export"
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setProductionModalOpen(false)}
            title="關閉製片工坊 (Esc)"
            className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* 頂部雙分頁切換列 */}
        <div className="grid grid-cols-2 border-b border-stroke bg-obsidian/70 text-xs shrink-0">
          <button
            type="button"
            onClick={() => setProductionModalOpen(true, "composite")}
            className={`flex items-center justify-center gap-2 py-2.5 font-bold transition-colors ${
              productionModalTab === "composite"
                ? "border-b-2 border-gold bg-gold/10 text-gold"
                : "text-zinc-400 hover:text-ink"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t("角色＋道具多圖合圖", "Character + Prop Compositor")}</span>
          </button>

          <button
            type="button"
            onClick={() => setProductionModalOpen(true, "assembly")}
            className={`flex items-center justify-center gap-2 py-2.5 font-bold transition-colors ${
              productionModalTab === "assembly"
                ? "border-b-2 border-gold bg-gold/10 text-gold"
                : "text-zinc-400 hover:text-ink"
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            <span>{t("完整單集串片匯出 MP4（零扣費）", "Episode MP4 Assembler ($0 FFmpeg)")}</span>
          </button>
        </div>

        {/* ============================================================ */}
        {/* Tab 1：角色＋道具合圖減負（Renoise 角色/產品庫 × 本機專案庫） */}
        {/* ============================================================ */}
        {productionModalTab === "composite" && (
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* 左側 5 欄：雙庫素材瀏覽器 */}
              <div className="chamfer-card lg:col-span-5 border border-stroke bg-panel p-3.5 space-y-3">
                <div className="grid grid-cols-3 gap-1 border border-stroke bg-obsidian p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLibSource("character")}
                    className={`chamfer-sm py-1.5 font-semibold transition-colors ${
                      libSource === "character"
                        ? "bg-gold text-obsidian"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    Renoise 角色
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibSource("product")}
                    className={`chamfer-sm py-1.5 font-semibold transition-colors ${
                      libSource === "product"
                        ? "bg-gold text-obsidian"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    Renoise 產品
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibSource("vps")}
                    className={`chamfer-sm py-1.5 font-semibold transition-colors ${
                      libSource === "vps"
                        ? "bg-ink text-obsidian"
                        : "text-zinc-400 hover:text-ink"
                    }`}
                  >
                    {t("本機資產庫", "Local Library")}
                  </button>
                </div>

                {/* 搜尋 ＋ 刷新 ＋ 上傳本機圖片 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative flex-1 min-w-[140px]">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
                    <input
                      value={libQuery}
                      onChange={(e) => setLibQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && libSource !== "vps") void loadSubjects();
                      }}
                      placeholder="搜尋角色／道具／本機圖..."
                      className="w-full border border-stroke bg-obsidian pl-8 pr-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </div>
                  {libSource !== "vps" && (
                    <button
                      type="button"
                      disabled={loadingSubjects}
                      onClick={() => void loadSubjects()}
                      className="chamfer-sm border border-stroke bg-obsidian p-2 text-zinc-300 hover:border-gold-border hover:text-gold"
                      title="重新查詢 Renoise 雲端庫"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${loadingSubjects ? "animate-spin" : ""}`}
                      />
                    </button>
                  )}
                  <label className="chamfer-sm inline-flex cursor-pointer items-center gap-1 border border-gold-border bg-gold/15 px-2.5 py-1.5 text-[11px] font-semibold text-gold hover:bg-gold/25">
                    {uploadingLocal ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    上傳本機圖
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingLocal}
                      onChange={(e) => void handleUploadLocalAsset(e)}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* 清單內容 */}
                <div className="max-h-[52dvh] overflow-y-auto space-y-2 pr-0.5">
                  {libSource !== "vps" ? (
                    loadingSubjects ? (
                      <div className="flex items-center justify-center gap-2 py-12 text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin text-gold" />
                        正在載入 Renoise {libSource === "character" ? "角色" : "產品"}庫...
                      </div>
                    ) : renoiseSubjects.length === 0 ? (
                      <div className="border border-dashed border-stroke bg-obsidian/60 p-6 text-center space-y-2.5">
                        <div className="text-zinc-300 font-semibold">
                          {renoiseStatus?.connected
                            ? "查無符合的 Renoise 項目"
                            : "尚未連結 Renoise 帳號（或目前為離線狀態）"}
                        </div>
                        {!renoiseStatus?.connected && (
                          <button
                            type="button"
                            onClick={() => {
                              setProductionModalOpen(false);
                              setPlatformsModalOpen(true, "renoise");
                            }}
                            className="chamfer-sm inline-flex items-center gap-1 bg-gold px-3 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            前往連結 Renoise 帳號
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {renoiseSubjects.map((item) => {
                          const firstPhoto = item.photos[0] || "";
                          const thumbKey = `${item.ref}:${firstPhoto}`;
                          const showImg = Boolean(firstPhoto) && !failedThumbs[thumbKey];
                          const defaultRole: CompositeSourceSlot["slotRole"] =
                            item.kind === "character" ? "character" : "prop";
                          return (
                            <button
                              key={item.ref}
                              type="button"
                              onClick={() =>
                                addSlot({
                                  slotRole: defaultRole,
                                  source: "renoise_subject",
                                  label: item.name,
                                  renoiseSubjectRef: item.ref,
                                  renoiseMaterialId: firstPhoto || undefined,
                                })
                              }
                              className="chamfer-sm group flex flex-col overflow-hidden border border-stroke bg-obsidian text-left hover:border-gold transition-colors"
                            >
                              <div className="relative aspect-[4/3] w-full bg-panel overflow-hidden border-b border-stroke">
                                {showImg ? (
                                  <img
                                    src={api.getRenoiseMaterialThumbUrl(firstPhoto)}
                                    alt={item.name}
                                    loading="lazy"
                                    onError={() =>
                                      setFailedThumbs((prev) => ({ ...prev, [thumbKey]: true }))
                                    }
                                    className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform"
                                  />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center text-zinc-500">
                                    {item.kind === "character" ? (
                                      <User className="h-7 w-7 text-gold/70" />
                                    ) : (
                                      <Package className="h-7 w-7 text-zinc-400" />
                                    )}
                                  </div>
                                )}
                                <span className="absolute bottom-1 right-1 rounded-sm bg-black/80 px-1.5 py-0.5 font-mono-tech text-[9px] text-[#D4BA82] border border-[#B3924D]/60">
                                  + 加入槽位
                                </span>
                              </div>
                              <div className="p-2 space-y-0.5">
                                <div className="truncate font-bold text-ink">
                                  {item.name}
                                </div>
                                <div className="truncate font-mono-tech text-[9px] text-zinc-400">
                                  {item.ref} · {item.photos.length} 圖
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )
                  ) : vpsImageAssets.length === 0 ? (
                    <div className="border border-dashed border-stroke bg-obsidian/60 p-6 text-center text-zinc-500">
                      本專案尚無本機圖片資產，可點擊上方「上傳本機圖」立即加入。
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {vpsImageAssets.map((asset) => {
                        const defaultRole: CompositeSourceSlot["slotRole"] =
                          asset.assetRole === "character"
                            ? "character"
                            : asset.assetRole === "scene"
                            ? "scene"
                            : "prop";
                        return (
                          <button
                            key={asset.assetId}
                            type="button"
                            onClick={() =>
                              addSlot({
                                slotRole: defaultRole,
                                source: "vps_asset",
                                label: asset.label,
                                localAssetId: asset.assetId,
                                renoiseMaterialId: asset.externalRefs?.renoiseMaterialId,
                              })
                            }
                            className="chamfer-sm group flex flex-col overflow-hidden border border-stroke bg-obsidian text-left hover:border-gold transition-colors"
                          >
                            <div className="relative aspect-[4/3] w-full bg-panel overflow-hidden border-b border-stroke">
                              {asset.httpUrl ? (
                                <img
                                  src={asset.httpUrl}
                                  alt={asset.label}
                                  loading="lazy"
                                  className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-zinc-500">
                                  <ImageIcon className="h-6 w-6" />
                                </div>
                              )}
                              <span className="absolute bottom-1 right-1 rounded-sm bg-black/80 px-1.5 py-0.5 font-mono-tech text-[9px] text-[#D4BA82] border border-[#B3924D]/60">
                                + 加入槽位
                              </span>
                            </div>
                            <div className="p-2 space-y-0.5">
                              <div className="truncate font-bold text-ink">{asset.label}</div>
                              <div className="truncate font-mono-tech text-[9px] text-zinc-400">
                                {asset.assetCode || asset.assetRole}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* 右側 7 欄：合圖減負控制台 ＋ 歷史合圖成果 */}
              <div className="lg:col-span-7 space-y-4">
                <div className="chamfer-card border border-gold-border/70 bg-panel p-4 space-y-3.5">
                  {/* 已選槽位 1–4 */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-gold">
                        合圖素材槽位 ({slots.length} / 4)
                      </span>
                      {slots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSlots([]);
                            setCompQuote(null);
                          }}
                          className="text-[11px] text-zinc-400 hover:text-signal-bright"
                        >
                          清空槽位
                        </button>
                      )}
                    </div>

                    {slots.length === 0 ? (
                      <div className="border border-dashed border-stroke bg-obsidian/70 py-5 text-center text-[11px] text-zinc-500">
                        {t(
                          "請從左側點選 1–4 張「Renoise 角色／產品」或「本機專案資產」加入合圖槽位",
                          "Pick 1–4 items from Renoise Cloud or your Local Library on the left"
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {slots.map((slot, idx) => (
                          <div
                            key={`${slot.source}_${idx}`}
                            className="chamfer-sm flex items-center justify-between gap-2 border border-gold-border/60 bg-obsidian px-2.5 py-2"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono-tech text-[10px] font-bold text-gold">
                                  #{idx + 1}
                                </span>
                                <span className="truncate font-semibold text-ink">
                                  {slot.label || slot.renoiseSubjectRef || slot.localAssetId}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={slot.slotRole}
                                  onChange={(e) => {
                                    const nextRole = e.target
                                      .value as CompositeSourceSlot["slotRole"];
                                    setSlots((prev) =>
                                      prev.map((s, i) =>
                                        i === idx ? { ...s, slotRole: nextRole } : s
                                      )
                                    );
                                    setCompQuote(null);
                                  }}
                                  className="border border-stroke bg-panel px-1.5 py-0.5 text-base sm:text-[10px] text-gold"
                                >
                                  {(
                                    Object.entries(SLOT_ROLE_LABELS) as Array<
                                      [CompositeSourceSlot["slotRole"], string]
                                    >
                                  ).map(([k, v]) => (
                                    <option key={k} value={k}>
                                      {v}
                                    </option>
                                  ))}
                                </select>
                                <span className="font-mono-tech text-[9px] text-zinc-500 uppercase">
                                  {slot.source === "vps_asset" ? t("本機", "LOCAL") : "RENOISE"}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSlots((prev) => prev.filter((_, i) => i !== idx));
                                setCompQuote(null);
                              }}
                              className="p-1 text-zinc-400 hover:text-signal-bright"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 畫幅比例 8 選（預設 3:4）＋ 引擎與解析度 */}
                  <div className="space-y-2 border-t border-stroke pt-3">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[11px] font-semibold text-zinc-300 mr-1">
                        輸出比例：
                      </span>
                      {ASPECT_RATIOS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setCompAspectRatio(r);
                            setCompQuote(null);
                          }}
                          className={`chamfer-sm border px-2 py-0.5 font-mono-tech text-[10px] font-semibold transition-colors ${
                            compAspectRatio === r
                              ? "border-gold bg-gold text-obsidian"
                              : "border-stroke bg-obsidian text-zinc-300 hover:border-gold-border"
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex border border-stroke bg-obsidian p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            setCompProvider("renoise");
                            setCompQuote(null);
                          }}
                          className={`chamfer-sm px-2.5 py-1 font-semibold ${
                            compProvider === "renoise"
                              ? "bg-gold text-obsidian"
                              : "text-zinc-400 hover:text-ink"
                          }`}
                        >
                          Renoise Seedream 5.5
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCompProvider("venice");
                            setCompQuote(null);
                          }}
                          className={`chamfer-sm px-2.5 py-1 font-semibold ${
                            compProvider === "venice"
                              ? "bg-ink text-obsidian"
                              : "text-zinc-400 hover:text-ink"
                          }`}
                        >
                          Venice Seedream 5.5 Edit
                        </button>
                      </div>

                      <div className="inline-flex border border-stroke bg-obsidian p-0.5 font-mono-tech text-[11px]">
                        {(["1k", "2k"] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              setCompResolution(r);
                              setCompQuote(null);
                            }}
                            className={`px-2 py-1 uppercase ${
                              compResolution === r
                                ? "bg-gold text-obsidian font-bold"
                                : "text-zinc-400 hover:text-ink"
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 一鍵範本詞 ＋ 可編輯合圖提示詞 */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-zinc-300">一鍵範本詞：</span>
                      {COMPOSITE_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => {
                            setCompPrompt(tpl.prompt);
                            setCompQuote(null);
                          }}
                          className="chamfer-sm border border-gold-border/70 bg-obsidian px-2 py-1 text-[10px] font-medium text-gold hover:bg-gold hover:text-obsidian transition-colors"
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={3}
                      value={compPrompt}
                      onChange={(e) => {
                        setCompPrompt(e.target.value);
                        setCompQuote(null);
                      }}
                      placeholder="描述角色姿勢、道具握法、服飾細節與統一打光方向..."
                      className="w-full border border-stroke bg-obsidian p-2.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                  </div>

                  {/* 輸出名稱、資產分類與雙向入庫設定 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-stroke pt-3">
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">輸出資產名稱</span>
                      <input
                        value={outputName}
                        onChange={(e) => setOutputName(e.target.value)}
                        placeholder="例：C01_主角_持燈籠定妝"
                        className="w-full border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">
                        {t("本機入庫資產分類", "Local Asset Category")}
                      </span>
                      <select
                        value={saveAssetRole}
                        onChange={(e) =>
                          setSaveAssetRole(e.target.value as "character" | "prop" | "scene")
                        }
                        className="w-full border border-stroke bg-obsidian px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                      >
                        <option value="character">角色 (character)</option>
                        <option value="prop">道具 (prop)</option>
                        <option value="scene">場景 (scene)</option>
                      </select>
                    </label>
                  </div>

                  <div className="space-y-2 border border-stroke bg-obsidian/70 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={addToCanvas}
                          onChange={(e) => setAddToCanvas(e.target.checked)}
                          className="accent-gold"
                        />
                        同時將合圖資產鋪上本集畫布（零額外扣費）
                      </label>
                      <span className="font-mono-tech text-[10px] text-zinc-400">
                        {t("預設永久存入本機專案資產庫", "Saved permanently in local project library")}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] text-gold font-semibold">
                          {t("同步寫回 Renoise 雲端角色／產品庫", "Sync back to Renoise Library")}
                        </span>
                        <select
                          value={renoiseSubjectAction}
                          onChange={(e) =>
                            setRenoiseSubjectAction(
                              e.target.value as "none" | "create" | "append_photos"
                            )
                          }
                          className="w-full border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink"
                        >
                          <option value="none">
                            {t("僅存本機資產庫（不寫回 Renoise）", "Local library only (no Renoise sync)")}
                          </option>
                          <option value="create">
                            {t("新建為 Renoise 角色／產品", "Create new Renoise subject")}
                          </option>
                          <option value="append_photos">
                            {t("追加附圖至既有 Renoise 項目", "Append photo to existing Renoise subject")}
                          </option>
                        </select>
                      </label>

                      {renoiseSubjectAction === "create" && (
                        <label className="space-y-1">
                          <span className="text-[10px] text-zinc-300">新建分類</span>
                          <select
                            value={renoiseSubjectKind}
                            onChange={(e) =>
                              setRenoiseSubjectKind(e.target.value as RenoiseSubjectKind)
                            }
                            className="w-full border border-stroke bg-panel px-2 py-1.5 text-base sm:text-xs text-ink"
                          >
                            <option value="character">角色 (character)</option>
                            <option value="product">產品／道具 (product)</option>
                          </select>
                        </label>
                      )}

                      {renoiseSubjectAction === "append_photos" && (
                        <label className="space-y-1">
                          <span className="text-[10px] text-zinc-300">目標項目 Ref</span>
                          <input
                            value={renoiseSubjectRef}
                            onChange={(e) => setRenoiseSubjectRef(e.target.value)}
                            list="renoise-subjects-ref-list"
                            placeholder="輸入或點選 @character:..."
                            className="w-full border border-stroke bg-panel px-2 py-1.5 font-mono-tech text-base sm:text-xs text-ink"
                          />
                          <datalist id="renoise-subjects-ref-list">
                            {renoiseSubjects.map((s) => (
                              <option key={s.ref} value={s.ref}>
                                {s.name}
                              </option>
                            ))}
                          </datalist>
                        </label>
                      )}
                    </div>

                    {renoiseSubjectAction === "create" && (
                      <input
                        value={renoiseSubjectDesc}
                        onChange={(e) => setRenoiseSubjectDesc(e.target.value)}
                        placeholder="選填：寫入 Renoise 角色／產品的簡短外觀說明..."
                        className="w-full border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink"
                      />
                    )}
                  </div>

                  {/* 報價確認結果或免費試算按鈕 */}
                  {compQuote ? (
                    <div className="chamfer-sm gold-border-glow border border-gold bg-obsidian p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-gold">
                            合圖免費試算完成（{compQuote.slotCount} 槽 → {compQuote.aspectRatio}）
                          </div>
                          <div className="font-mono-tech text-[10px] text-zinc-400">
                            {compQuote.provider.toUpperCase()} · {compQuote.modelId} ·{" "}
                            {compQuote.resolution}
                          </div>
                        </div>
                        <div className="font-mono-tech text-base font-bold text-gold">
                          {typeof compQuote.estimatedCredits === "number"
                            ? `${compQuote.estimatedCredits} 積分`
                            : typeof compQuote.estimatedUsd === "number"
                            ? `$${compQuote.estimatedUsd.toFixed(4)} USD`
                            : "就緒"}
                        </div>
                      </div>
                      {compQuote.warnings.length > 0 && (
                        <div className="border border-gold-border/60 bg-gold/10 p-2 text-[11px] text-ink space-y-1">
                          {compQuote.warnings.map((w, i) => (
                            <div key={i} className="flex items-start gap-1">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gold" />
                              <span>{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setCompQuote(null)}
                          className="chamfer-sm border border-stroke px-3 py-2 text-zinc-300"
                        >
                          重新調整
                        </button>
                        <button
                          type="button"
                          disabled={runningComp}
                          onClick={() => void handleRunComposite()}
                          className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                        >
                          {runningComp ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Check className="h-4 w-4" />
                          )}
                          {runningComp ? "正在合成並入庫..." : "確認合成並入庫"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={quotingComp || slots.length === 0 || !compPrompt.trim()}
                      onClick={() => void handleQuoteComposite()}
                      className="chamfer-sm flex w-full items-center justify-center gap-2 bg-gold py-2.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[42px] transition-colors"
                    >
                      {quotingComp ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Calculator className="h-4 w-4" />
                      )}
                      免費試算合圖報價
                    </button>
                  )}
                </div>

                {/* 歷史合圖成果預覽列 */}
                <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-ink">
                      歷史合圖成果 ({composites.length})
                    </span>
                    <button
                      type="button"
                      disabled={loadingComposites}
                      onClick={() => void loadComposites()}
                      className="text-[11px] text-zinc-400 hover:text-gold"
                    >
                      刷新
                    </button>
                  </div>
                  {composites.length === 0 ? (
                    <div className="py-5 text-center text-[11px] text-zinc-500">
                      {t("尚無合圖成果紀錄。", "No composite results yet.")}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      {composites.map((rec) => (
                        <div
                          key={rec.compositeId}
                          className="chamfer-sm overflow-hidden border border-stroke bg-obsidian"
                        >
                          <div
                            onClick={() =>
                              openLightbox({
                                url: rec.httpUrl,
                                title: `${rec.assetCode} · ${rec.outputName}`,
                                subtitle: `${rec.aspectRatio} · ${rec.provider.toUpperCase()}`,
                              })
                            }
                            className="relative aspect-[4/3] bg-black cursor-zoom-in overflow-hidden border-b border-stroke"
                          >
                            <img
                              src={rec.httpUrl}
                              alt={rec.outputName}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                            <span className="absolute top-1 right-1 rounded-sm bg-black/80 p-1 text-[#D4BA82] border border-[#B3924D]/60">
                              <ZoomIn className="h-3 w-3" />
                            </span>
                            <span className="absolute bottom-1 left-1 bg-gold px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-obsidian">
                              {rec.assetCode}
                            </span>
                          </div>
                          <div className="p-2 space-y-0.5">
                            <div className="truncate font-semibold text-ink">
                              {rec.outputName}
                            </div>
                            <div className="truncate font-mono-tech text-[9px] text-zinc-400">
                              {rec.aspectRatio} · {rec.provider.toUpperCase()}
                              {rec.renoiseMaterialId ? ` · @${rec.renoiseMaterialId}` : ""}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* Tab 2：完整單集串片匯出 MP4（本機 FFmpeg 零扣費） */}
        {/* ============================================================ */}
        {productionModalTab === "assembly" && (
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* 左側 5 欄：專案影片 Takes 素材池（零 <video> 標籤防偷流） */}
              <div className="chamfer-card lg:col-span-5 border border-stroke bg-panel p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex border border-stroke bg-obsidian p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setTakesScope("episode")}
                      className={`chamfer-sm px-2.5 py-1 font-semibold ${
                        takesScope === "episode"
                          ? "bg-gold text-obsidian"
                          : "text-zinc-400 hover:text-ink"
                      }`}
                    >
                      本集影片
                    </button>
                    <button
                      type="button"
                      onClick={() => setTakesScope("all")}
                      className={`chamfer-sm px-2.5 py-1 font-semibold ${
                        takesScope === "all"
                          ? "bg-gold text-obsidian"
                          : "text-zinc-400 hover:text-ink"
                      }`}
                    >
                      全部集數
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={loadingTakes}
                    onClick={() => void loadVideoTakes()}
                    className="chamfer-sm border border-stroke bg-obsidian p-1.5 text-zinc-300 hover:border-gold-border hover:text-gold"
                    title="刷新影片 Takes"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingTakes ? "animate-spin" : ""}`} />
                  </button>
                </div>

                <div className="max-h-[54dvh] overflow-y-auto space-y-2 pr-0.5">
                  {loadingTakes ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin text-gold" />
                      正在讀取專案影片 Takes...
                    </div>
                  ) : videoTakes.length === 0 ? (
                    <div className="border border-dashed border-stroke bg-obsidian/60 p-6 text-center text-zinc-500">
                      {takesScope === "episode"
                        ? "本集尚無可用影片 Take，可切換「全部集數」或先於畫布生成影片。"
                        : "本專案尚無可用影片 Take。"}
                    </div>
                  ) : (
                    videoTakes.map((item) => (
                      <button
                        key={`${item.episodeId}:${item.nodeId}:${item.take.takeId}`}
                        type="button"
                        onClick={() => appendTakeToTimeline(item)}
                        className="chamfer-sm group flex w-full items-center gap-2.5 border border-stroke bg-obsidian p-2 text-left hover:border-gold transition-colors"
                      >
                        <div className="relative h-12 w-24 shrink-0 overflow-hidden border border-stroke bg-black">
                          {item.take.thumbUrl ? (
                            <img
                              src={item.take.thumbUrl}
                              alt={item.take.takeId}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-zinc-500">
                              <Film className="h-4 w-4 text-gold/70" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="truncate font-bold text-ink">{item.nodeLabel}</div>
                          <div className="flex flex-wrap items-center gap-1.5 font-mono-tech text-[10px] text-zinc-400">
                            <span className="text-gold">{item.take.takeId}</span>
                            <span>{item.episodeName}</span>
                            {typeof item.take.durationSec === "number" && (
                              <span>{item.take.durationSec}s</span>
                            )}
                          </div>
                        </div>
                        <span className="chamfer-sm shrink-0 border border-gold-border bg-gold/15 px-2 py-1 text-[10px] font-bold text-gold group-hover:bg-gold group-hover:text-obsidian">
                          + 加入
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              {/* 右側 7 欄：串片時間軸 ＋ 參數 ＋ 已匯出成片歷史 */}
              <div className="lg:col-span-7 space-y-4">
                <div className="chamfer-card border border-gold-border/70 bg-panel p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-gold">
                      串片時間軸序列（{timelineClips.length} 段 · 預計{" "}
                      <span className="font-mono-tech">{totalTimelineSec.toFixed(1)}s</span>）
                    </div>
                    {timelineClips.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTimelineClips([])}
                        className="text-[11px] text-zinc-400 hover:text-signal-bright"
                      >
                        清空序列
                      </button>
                    )}
                  </div>

                  {timelineClips.length === 0 ? (
                    <div className="border border-dashed border-stroke bg-obsidian/70 py-6 text-center text-[11px] text-zinc-500">
                      {t(
                        "從左側點擊影片 Take 加入時間軸，可任意調整上下順序並免費在本機串成完整 MP4",
                        "Click video takes on the left to add them to the timeline, reorder freely, and export a complete MP4 locally for $0"
                      )}
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                      {timelineClips.map((clip, idx) => (
                        <div
                          key={clip.uid}
                          className="chamfer-sm flex items-center justify-between gap-2 border border-stroke bg-obsidian px-2.5 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono-tech text-[11px] font-bold text-gold shrink-0">
                              #{String(idx + 1).padStart(2, "0")}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-ink">
                                {clip.label}
                              </div>
                              <div className="font-mono-tech text-[10px] text-zinc-400">
                                {clip.episodeName} · {clip.durationSec.toFixed(1)}s
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveTimelineClip(idx, -1)}
                              title="上移"
                              className="border border-stroke bg-panel p-1.5 text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === timelineClips.length - 1}
                              onClick={() => moveTimelineClip(idx, 1)}
                              title="下移"
                              className="border border-stroke bg-panel p-1.5 text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setTimelineClips((prev) => prev.filter((_, i) => i !== idx))
                              }
                              title="移除"
                              className="border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-signal hover:text-signal-bright"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 輸出參數設定 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-stroke pt-3">
                    <label className="space-y-1 sm:col-span-2">
                      <span className="text-[11px] text-zinc-300">成片檔案標題</span>
                      <input
                        value={assemblyTitle}
                        onChange={(e) => setAssemblyTitle(e.target.value)}
                        placeholder="例：DemoFilm_EP01_完整成片"
                        className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">切鏡轉場模式</span>
                      <select
                        value={transition}
                        onChange={(e) => setTransition(e.target.value as AssemblyTransition)}
                        className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink"
                      >
                        <option value="hard_cut">硬切（Hard Cut）</option>
                        <option value="fade_black">黑場淡入淡出（Fade Black）</option>
                        <option value="crossfade">平滑疊化（Crossfade）</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">轉場秒數（0.1–1.5s）</span>
                      <input
                        type="number"
                        min={0.1}
                        max={1.5}
                        step={0.05}
                        disabled={transition === "hard_cut"}
                        value={transitionSec}
                        onChange={(e) => setTransitionSec(Number(e.target.value))}
                        className="w-full border border-stroke bg-obsidian px-2.5 py-2 font-mono-tech text-base sm:text-xs text-ink disabled:opacity-40"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">目標畫幅</span>
                      <select
                        value={targetAspectRatio}
                        onChange={(e) =>
                          setTargetAspectRatio(
                            e.target.value as "match_first" | "21:9" | "16:9" | "9:16"
                          )
                        }
                        className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink"
                      >
                        <option value="match_first">跟隨首段畫幅</option>
                        <option value="21:9">21:9 電影寬銀幕</option>
                        <option value="16:9">16:9 標準橫式</option>
                        <option value="9:16">9:16 直式短劇</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-zinc-300">輸出解析度</span>
                      <select
                        value={targetResolution}
                        onChange={(e) =>
                          setTargetResolution(e.target.value as AssemblyResolution)
                        }
                        className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink"
                      >
                        <option value="match_first">跟隨首段解析度</option>
                        <option value="1080p">1080p 正式母帶</option>
                        <option value="720p">720p 快速成片</option>
                      </select>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={assembling || timelineClips.length === 0}
                    onClick={() => void handleAssembleEpisode()}
                    className="chamfer-sm flex w-full items-center justify-center gap-2 bg-gold py-3 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[44px] transition-colors"
                  >
                    {assembling ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("正在本機正規化並串片匯出 MP4...", "Assembling and exporting episode MP4 locally...")}
                      </>
                    ) : (
                      <>
                        <Film className="h-4 w-4" />
                        {t("一鍵免費串片匯出完整 MP4（$0 / 0 積分）", "Export Full Episode MP4 Free ($0 / 0 credits)")}
                      </>
                    )}
                  </button>
                </div>

                {/* 已匯出成片歷史清單 */}
                <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-ink">
                      已匯出完整單集 MP4 ({assemblies.length})
                    </span>
                    <button
                      type="button"
                      disabled={loadingAssemblies}
                      onClick={() => void loadAssemblies()}
                      className="text-[11px] text-zinc-400 hover:text-gold"
                    >
                      刷新
                    </button>
                  </div>

                  {assemblies.length === 0 ? (
                    <div className="py-5 text-center text-[11px] text-zinc-500">
                      尚無匯出成片，加入多段影片後點擊上方按鈕即可免費串成單一 MP4。
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {assemblies.map((asm) => {
                        const isPlayingInline = playingAssemblyId === asm.assemblyId;
                        const isConfirmDel = confirmDeleteAssemblyId === asm.assemblyId;
                        return (
                          <div
                            key={asm.assemblyId}
                            className="chamfer-sm border border-stroke bg-obsidian p-3 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-bold text-ink truncate">{asm.title}</div>
                                <div className="font-mono-tech text-[10px] text-zinc-400">
                                  {asm.clipCount} 段 · {asm.totalDurationSec.toFixed(1)}s ·{" "}
                                  {formatFileSize(asm.sizeBytes)}
                                  {asm.width && asm.height ? ` · ${asm.width}×${asm.height}` : ""} ·{" "}
                                  {asm.transition}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPlayingAssemblyId(isPlayingInline ? null : asm.assemblyId)
                                  }
                                  className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold hover:text-obsidian transition-colors"
                                >
                                  <Play className="h-3 w-3" />
                                  {isPlayingInline ? "收合播放" : "即時播放"}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    openReviewRoom({
                                      projectId: currentProjectId,
                                      episodeId: asm.episodeId,
                                      episodeName: activeEpisodeName,
                                      nodeId: asm.assemblyId,
                                      nodeLabel: `單集串片 · ${asm.title}`,
                                      take: {
                                        takeId: asm.assemblyId,
                                        jobId: asm.assemblyId,
                                        createdAt: asm.createdAt,
                                        mediaType: "video",
                                        filePath: asm.filePath,
                                        httpUrl: asm.httpUrl,
                                        thumbUrl: asm.posterUrl,
                                        durationSec: asm.totalDurationSec,
                                        resolution:
                                          asm.width && asm.height
                                            ? `${asm.width}x${asm.height}`
                                            : asm.targetResolution,
                                        starred: false,
                                      },
                                    })
                                  }
                                  className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-semibold text-gold-light hover:bg-gold hover:text-obsidian transition-colors"
                                >
                                  <Clapperboard className="h-3 w-3" />
                                  審片室
                                </button>

                                <a
                                  href={asm.httpUrl}
                                  download
                                  className="chamfer-sm inline-flex items-center gap-1 border border-stroke bg-panel px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-gold-border hover:text-gold"
                                >
                                  <Download className="h-3 w-3" />
                                  下載 MP4
                                </a>

                                {isConfirmDel ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAssemblyId(null)}
                                      className="border border-stroke px-2 py-1 text-[10px] text-zinc-300"
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deletingAssemblyId === asm.assemblyId}
                                      onClick={() => void handleDeleteAssembly(asm.assemblyId)}
                                      className="bg-signal px-2 py-1 text-[10px] font-bold text-white"
                                    >
                                      確定刪除
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAssemblyId(asm.assemblyId)}
                                    title="刪除成片"
                                    className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-signal hover:text-signal-bright"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {isPlayingInline ? (
                              <video
                                src={asm.httpUrl}
                                poster={asm.posterUrl}
                                preload="metadata"
                                controls
                                playsInline
                                className="w-full max-h-64 border border-stroke bg-black"
                              />
                            ) : (
                              asm.posterUrl && (
                                <img
                                  src={asm.posterUrl}
                                  alt={asm.title}
                                  loading="lazy"
                                  onClick={() => setPlayingAssemblyId(asm.assemblyId)}
                                  className="aspect-[21/9] w-full object-cover border border-stroke cursor-pointer hover:border-gold-border"
                                />
                              )
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
