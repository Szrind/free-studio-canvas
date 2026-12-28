import React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  ClipboardPaste,
  FileJson,
  Film,
  Grid2x2,
  Image as ImageIcon,
  Lightbulb,
  Link2,
  Loader2,
  Lock,
  Map as MapIcon,
  Monitor,
  Moon,
  Music,
  PanelLeft,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  Sun,
  Upload,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { api, type PipelineTakeItem } from "../api";
import { formatDefaultEpisodeName, useI18n } from "../i18n";
import { useStudioStore } from "../store";
import { useIdeaStore, type DisplayModePref } from "../ideaStore";
import {
  getPresetDisplayName,
  resolveFriendlyModelName,
} from "../utils/modelDisplay";
import { CircularBalanceIcon } from "./CircularBalanceGauge";
import { ApprovalCameraStrip } from "./ApprovalCameraStrip";
import { ApprovalContinuityStrip } from "./ApprovalContinuityStrip";
import { ActiveJobsStatusBar, JobExecutionFeed } from "./ActiveJobsPanel";
import { ParallaxBackdrop } from "./ParallaxBackdrop";
import { IdeaEvolutionModal } from "./idea/IdeaEvolutionModal";
import { TemplateLibraryModal } from "./TemplateLibraryModal";
import { RenoiseMediaBrowser } from "./RenoiseMediaBrowser";
import { LazyChunkErrorBoundary } from "./LazyChunkErrorBoundary";

const LazyDesktopCanvasView = React.lazy(() => import("./DesktopCanvasView"));

/**
 * 專屬行動端薄殼（MobileShell — 黑金工作台版｜`<1024px` 同 React 樹，摺疊機展開 0 狀態蒸發！）
 * 4 主底欄：💡 演變 / 🛡️ 審核 / ✂️ 復刻 / 🎬 審片（含 Pipeline-First 成片流與畫布逃生門）
 * 100% 共用 useStudioStore / useIdeaStore / api.ts，零 /api/mobile/*，零 window.confirm
 */
export function MobileShell() {
  const {
    health,
    veniceStatus,
    renoiseStatus,
    projects,
    currentProjectId,
    projectMeta,
    episodes,
    currentEpisodeId,
    revision,
    nodes,
    pendingApprovals,
    activeJobs,
    recentJobs,
    analyses,
    manifest,
    presets,
    activeStyle,
    sseConnected,
    sidebarOpen,
    bootstrap,
    refreshProject,
    createNewProject,
    setSidebarOpen,
    setPlatformsModalOpen,
    setTemplateModalOpen,
    setStyleModalOpen,
    setProductionModalOpen,
    pushToast,
    uiTheme,
    setUiTheme,
    toggleUiTheme,
  } = useStudioStore();
  const { t, lang, isEn, setUiLang, toggleUiLang } = useI18n();

  const {
    displayMode,
    activeMobileTab,
    pendingSharePayload,
    currentIdeaId,
    activeRunsByStage,
    bundle,
    setDisplayMode,
    setActiveMobileTab,
    setPendingSharePayload,
    setInputDraft,
    setActiveStage,
    createIdeaAndSelect,
    openReviewRoom,
    openLightbox,
  } = useIdeaStore();

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [liveConfirmOpen, setLiveConfirmOpen] = React.useState(false);
  const [newProjectTitle, setNewProjectTitle] = React.useState("");
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);

  // 成片審片流本地狀態（嚴格零 <video> 列表，點卡才進 21:9 審片室掛載播片）
  const [takeScope, setTakeScope] = React.useState<"episode" | "all">("episode");
  const [pipelineTakes, setPipelineTakes] = React.useState<PipelineTakeItem[]>([]);
  const [loadingTakes, setLoadingTakes] = React.useState(false);

  // 復刻與資產分頁本地狀態
  const [repSubTab, setRepSubTab] = React.useState<"analyze" | "results" | "assets">("analyze");
  const [assetSubView, setAssetSubView] = React.useState<"renoise" | "local">("renoise");
  const [sourceUrl, setSourceUrl] = React.useState("");
  const [busyRep, setBusyRep] = React.useState(false);
  const [renoiseMapText, setRenoiseMapText] = React.useState("");
  const [busyApproveId, setBusyApproveId] = React.useState<string | null>(null);
  const approvingJobRef = React.useRef<string | null>(null);
  const [confirmApproveJobId, setConfirmApproveJobId] = React.useState<string | null>(null);
  const [busyTg, setBusyTg] = React.useState(false);
  const [testingTg, setTestingTg] = React.useState(false);
  const [brokenThumbs, setBrokenThumbs] = React.useState<Record<string, true>>({});

  const loadPipelineTakes = React.useCallback(async () => {
    if (!currentProjectId) return;
    setLoadingTakes(true);
    try {
      const scopeParam = takeScope === "all" ? "all" : currentEpisodeId;
      const res = await api.listProjectTakes(currentProjectId, scopeParam);
      setPipelineTakes(res.takes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const enNow = useStudioStore.getState().uiLang === "en";
      pushToast(
        "error",
        enNow ? `Failed to load review takes: ${msg}` : `載入成片審片流失敗：${msg}`
      );
    } finally {
      setLoadingTakes(false);
    }
  }, [currentProjectId, currentEpisodeId, takeScope, pushToast]);

  React.useEffect(() => {
    if (activeMobileTab === "review" && currentProjectId) {
      void loadPipelineTakes();
    }
  }, [activeMobileTab, currentProjectId, revision, loadPipelineTakes]);

  // visualViewport 偵測虛擬鍵盤彈出，自動收起底部 4-Tab 列防 iOS/Android 遮字
  React.useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const drop = window.innerHeight - vv.height;
      setKeyboardOpen(drop > 140);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  const videoPresets = React.useMemo(
    () => presets.filter((p) => p.kind === "video" && p.enabled !== false),
    [presets]
  );
  const [videoPresetId, setVideoPresetId] = React.useState("venice.happywan_r2v");

  const hasActiveRun = Object.keys(activeRunsByStage).length > 0;
  const hasPendingDiff = Boolean(bundle?.pendingProposal);

  const handlePasteClipboardAndFill = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      const match = text.match(/https?:\/\/[^\s"'<>]+/i);
      const extracted = match ? match[0] : text;
      if (!extracted) {
        pushToast("warn", t("剪貼簿目前為空，請先複製影片連結", "Clipboard is empty — copy a video link first"));
        return;
      }
      setSourceUrl(extracted);
      pushToast("success", t("已貼上連結，確認後點擊「開始影片拆解」！", "Link pasted — tap 'Start Video Breakdown' when ready!"));
    } catch {
      pushToast("warn", t("瀏覽器未授權直接讀取剪貼簿，請直接長按下方輸入框貼上", "Clipboard read blocked — long-press the input box below to paste"));
    }
  };

  const handleAnalyzeUrl = async (urlToAnalyze: string) => {
    if (!currentProjectId || !urlToAnalyze.trim()) return;
    setBusyRep(true);
    try {
      const res = await api.analyzeVideoUrlOrPath(currentProjectId, {
        sourceUrl: urlToAnalyze.trim(),
        sceneThreshold: 0.28,
        minShotDurationSec: 0.8,
      });
      await refreshProject(currentProjectId, true);
      setSourceUrl("");
      setRepSubTab("results");
      pushToast(
        "success",
        t(
          `拆解完成！切出 ${res.shots.length} 鏡與 ${res.contactSheets.length} 張 2x2 拼圖`,
          `Breakdown complete! ${res.shots.length} shots & ${res.contactSheets.length} 2x2 contact sheets`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRep(false);
    }
  };

  const handleUploadVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentProjectId) return;
    setBusyRep(true);
    try {
      const fd = new FormData();
      fd.append("sceneThreshold", "0.28");
      fd.append("minShotDurationSec", "0.8");
      fd.append("file", file);
      const res = await api.analyzeVideoUpload(currentProjectId, fd);
      await refreshProject(currentProjectId, true);
      setRepSubTab("results");
      pushToast(
        "success",
        t(`上傳拆解完成！偵測 ${res.shots.length} 鏡`, `Upload breakdown complete! ${res.shots.length} shots detected`)
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRep(false);
      e.target.value = "";
    }
  };

  const handleApproveJob = async (jobId: string) => {
    if (!currentProjectId || approvingJobRef.current === jobId) return;
    approvingJobRef.current = jobId;
    const jobObj = pendingApprovals.find((j) => j.jobId === jobId);
    const clipLabel =
      (jobObj && nodes.find((n) => n.id === jobObj.nodeId)?.data.label?.trim()) ||
      jobObj?.nodeId ||
      jobId;
    setBusyApproveId(jobId);
    try {
      await api.approveJob(currentProjectId, jobId);
      await refreshProject(currentProjectId, true);
      setConfirmApproveJobId(null);
      pushToast(
        "success",
        t(
          `已核准並送出「${clipLabel}」，上方狀態欄可即時追蹤進度！`,
          `Approved & submitted "${clipLabel}" — track live progress in the status bar!`
        )
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      if (approvingJobRef.current === jobId) approvingJobRef.current = null;
      setBusyApproveId(null);
    }
  };

  const handleRejectJob = async (jobId: string) => {
    if (!currentProjectId) return;
    setBusyApproveId(jobId);
    try {
      await api.rejectJob(
        currentProjectId,
        jobId,
        t("使用者於行動端審核頁駁回", "Rejected by user from mobile approval queue")
      );
      await refreshProject(currentProjectId, true);
      pushToast("info", t(`已駁回任務 ${jobId}（未扣款）`, `Rejected job ${jobId} (no charge)`));
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyApproveId(null);
    }
  };

  const handleToggleProviderMode = async (next: "mock" | "live") => {
    try {
      await api.setProviderMode(next);
      await bootstrap();
      setLiveConfirmOpen(false);
      pushToast(
        next === "live" ? "warn" : "info",
        next === "live"
          ? t("已切換至 LIVE 正式扣費模式", "Switched to LIVE paid mode")
          : t("已切回 MOCK 零扣費測試模式", "Switched back to zero-cost MOCK mode")
      );
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : String(err));
    }
  };

  const handleShareToReplication = async () => {
    if (!pendingSharePayload) return;
    const targetUrl = pendingSharePayload.url;
    setPendingSharePayload(null);
    setActiveMobileTab("replication");
    setRepSubTab("analyze");
    setSourceUrl(targetUrl);
    await handleAnalyzeUrl(targetUrl);
  };

  const handleShareToIdeaDraft = async () => {
    if (!pendingSharePayload || !currentProjectId) return;
    const text = [pendingSharePayload.title, pendingSharePayload.rawText, pendingSharePayload.url]
      .filter(Boolean)
      .join("\n");
    setPendingSharePayload(null);
    setActiveMobileTab("ideas");
    let targetIdeaId = currentIdeaId;
    if (!targetIdeaId) {
      targetIdeaId = await createIdeaAndSelect(
        currentProjectId,
        pendingSharePayload.title.slice(0, 24) || t("分享靈感草稿", "Shared Idea Draft")
      );
    }
    if (targetIdeaId) {
      const prev = useIdeaStore.getState().inputDrafts[`${targetIdeaId}:prose`] || "";
      setInputDraft(targetIdeaId, "prose", prev ? `${prev}\n\n${text}` : text);
      setActiveStage("prose");
      pushToast("success", t("已將分享連結與筆記存入想法演變草稿！", "Saved shared link & notes into Idea Draft!"));
    }
  };

  const activeProjectName =
    projects.find((p) => p.projectId === currentProjectId)?.name ||
    projectMeta?.name ||
    t("選擇專案", "Select Project");
  const activeEpisodeName = formatDefaultEpisodeName(
    episodes.find((e) => e.episodeId === currentEpisodeId)?.name,
    isEn
  );
  const veniceConnected = Boolean(veniceStatus?.configured ?? health?.veniceConfigured);

  return (
    <div className="flex h-[100dvh] w-screen flex-col bg-obsidian text-ink overflow-hidden">
      {/* 行動端黑金極簡單列頂部 HUD（側面欄＋專案／集數＋圓形餘額環＋LIVE＋設定，絕不擠壓位移） */}
      <header className="z-30 shrink-0 border-b border-stroke bg-surface/95 backdrop-blur pt-[env(safe-area-inset-top)]">
        <div className="flex h-12 items-center justify-between gap-1.5 px-2.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={t("開啟側面欄（專案與集數子畫布）", "Toggle Sidebar (Projects & Episodes)")}
              className={`chamfer-sm inline-flex items-center justify-center border p-2 shrink-0 min-h-[36px] min-w-[36px] transition-colors ${
                sidebarOpen
                  ? "border-gold bg-gold text-obsidian"
                  : "border-stroke bg-panel text-zinc-200 hover:border-gold-border hover:text-gold"
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="chamfer-sm flex items-center gap-1 border border-stroke bg-obsidian px-2 py-1.5 text-xs text-ink min-w-0 max-w-full hover:border-gold-border transition-colors"
            >
              <span className="truncate font-bold max-w-[130px] sm:max-w-[180px]">
                {activeProjectName}
              </span>
              <span className="text-zinc-500 shrink-0">/</span>
              <span className="truncate border border-gold-border/60 bg-gold/15 px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-gold max-w-[110px] sm:max-w-[180px]">
                {activeEpisodeName}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setPlatformsModalOpen(true)}
              title={t("查看雙平台即時餘額", "Provider Connections & Balances")}
              className="chamfer-sm inline-flex items-center gap-1.5 border border-gold-border bg-panel px-2 py-1.5 text-[11px] font-semibold text-gold hover:bg-gold/15 transition-colors"
            >
              <CircularBalanceIcon
                veniceActive={veniceConnected}
                renoiseActive={Boolean(renoiseStatus?.connected)}
                className="h-4 w-4 shrink-0"
              />
              <span className="hidden sm:inline">{t("餘額", "Balance")}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (health?.providerMode === "live") {
                  void handleToggleProviderMode("mock");
                } else {
                  setLiveConfirmOpen(true);
                }
              }}
              className={`chamfer-sm inline-flex items-center gap-1 px-2 py-1 font-mono-tech text-[10px] uppercase border transition-colors ${
                health?.providerMode === "live"
                  ? "border-stroke bg-panel text-ink font-bold"
                  : "border-stroke bg-panel text-zinc-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health?.providerMode === "live" ? "bg-signal" : "bg-zinc-500"
                }`}
              />
              {health?.providerMode === "live" ? "LIVE" : "MOCK"}
            </button>

            {/* 窄螢幕手機將語言與深淺主題收進設定選單，為專案與集數名稱保留充裕閱讀空間 */}
            <button
              type="button"
              onClick={toggleUiLang}
              title={t("切換英文 (EN)", "Switch to 繁中")}
              className="hidden sm:inline-flex chamfer-sm border border-stroke bg-panel px-1.5 py-1 font-mono-tech text-[10px] font-bold text-gold hover:border-gold-border transition-colors"
            >
              {lang === "en" ? "繁中" : "EN"}
            </button>

            <button
              type="button"
              onClick={toggleUiTheme}
              title={uiTheme === "dark" ? t("切換淺白暗金模式", "Light Mode") : t("切換深黑暗金模式", "Dark Mode")}
              className="hidden sm:inline-flex chamfer-sm border border-stroke bg-panel p-1.5 text-gold hover:border-gold-border transition-colors"
            >
              {uiTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-300 hover:border-gold-border hover:text-gold transition-colors"
              title={t("工具箱與工作台設定", "Tools & Studio Settings")}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* 全分頁常駐即時生成狀態欄（送出後立刻顯示進度、階段與已耗時，點擊直達進度頁） */}
      <ActiveJobsStatusBar
        onOpenProgress={() => setActiveMobileTab("approvals")}
        onOpenReviewFallback={() => setActiveMobileTab("review")}
      />

      {/* 主分頁工作區（同樹零卸載，底層掛載輕量多層視差光場） */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        <ParallaxBackdrop showCinemaGuides={false} />
        <div className="relative z-10 h-full w-full">
        {activeMobileTab === "ideas" && (
          <IdeaEvolutionModal
            displayVariant="embedded"
            onExportedToCanvas={() => setActiveMobileTab("canvas")}
          />
        )}

        {activeMobileTab === "approvals" && (
          <div className="h-full overflow-y-auto p-3 sm:p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-gold">
                <ShieldAlert className="h-4 w-4 text-gold shrink-0" />
                <span>
                  {t("扣費核准與生成進度", "Approvals & Live Jobs")} ({pendingApprovals.length})
                </span>
                {activeJobs.length > 0 && (
                  <span className="chamfer-sm inline-flex items-center gap-1 bg-gold px-2 py-0.5 font-mono-tech text-[10px] font-bold text-obsidian">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t("生成中", "Running")} {activeJobs.length}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void refreshProject(undefined, false)}
                className="chamfer-sm border border-stroke bg-panel px-2.5 py-1 text-xs text-zinc-300 hover:border-gold-border hover:text-gold shrink-0"
              >
                {t("刷新", "Refresh")}
              </button>
            </div>

            {pendingApprovals.length === 0 ? (
              <div
                className={`chamfer-card border border-dashed border-stroke text-center text-xs text-zinc-400 ${
                  activeJobs.length > 0 ||
                  recentJobs.some(
                    (j) => j.status !== "AWAITING_APPROVAL" && j.status !== "QUOTED"
                  )
                    ? "py-3.5 px-3"
                    : "py-16"
                }`}
              >
                {t("目前沒有待核准的新請求。", "No pending paid generation requests.")}
                {activeJobs.length > 0 && (
                  <span className="ml-1 text-gold-light">
                    {t("已送出的片段正在下方即時生成中。", "Submitted clips are generating below.")}
                  </span>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingApprovals.map((job) => {
                  const clipLabel =
                    nodes.find((n) => n.id === job.nodeId)?.data.label?.trim() || job.nodeId;
                  return (
                  <div
                    key={job.jobId}
                    className="chamfer-card gold-border-glow border border-gold-border bg-panel p-4 space-y-3 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-ink truncate" title={`${clipLabel} · ${job.nodeId} · ${job.modelId}`}>
                          {clipLabel} · {resolveFriendlyModelName(presets, job.modelId, job.presetId, isEn)}
                        </div>
                        <div className="font-mono-tech text-[11px] text-zinc-400">
                          {t("發起：", "By: ")}<span className="text-gold-light">{job.requestedBy}</span> ·{" "}
                          {job.providerMode.toUpperCase()}
                        </div>
                      </div>
                      <div className="chamfer-sm border border-gold-border bg-gold/10 px-2.5 py-1 text-right shrink-0">
                        <div className="font-mono-tech font-bold text-gold-light">
                          {job.provider === "renoise" && typeof job.estimatedCredits === "number"
                            ? `${job.estimatedCredits} ${t("積分", "pts")}`
                            : `$${job.estimatedUsd.toFixed(4)}`}
                        </div>
                      </div>
                    </div>

                    {job.quoteSnapshot.warnings.length > 0 && (
                      <div className="border border-gold-border/60 bg-gold/10 p-2 text-[11px] text-ink space-y-1">
                        {job.quoteSnapshot.warnings.map((w, i) => (
                          <div key={i} className="flex items-start gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gold" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="max-h-44 overflow-y-auto whitespace-pre-wrap border border-stroke bg-obsidian p-2.5 text-[11px] leading-relaxed text-zinc-200">
                      {job.quoteSnapshot.resolvedPrompt || t("（無提示詞）", "(No prompt)")}
                    </div>

                    <ApprovalCameraStrip nodeId={job.nodeId} />

                    <ApprovalContinuityStrip
                      continuity={job.continuityContext}
                      fallbackPrompt={job.quoteSnapshot.resolvedPrompt}
                    />

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyApproveId === job.jobId}
                        onClick={() => void handleRejectJob(job.jobId)}
                        className="chamfer-sm inline-flex items-center justify-center gap-1 border border-signal/60 bg-signal/15 py-2.5 font-semibold text-signal-bright min-h-[44px] hover:bg-signal/25"
                      >
                        <XCircle className="h-4 w-4" />
                        {t("駁回", "Reject")}
                      </button>
                      <button
                        type="button"
                        disabled={busyApproveId === job.jobId}
                        onClick={() => setConfirmApproveJobId(job.jobId)}
                        className="chamfer-sm inline-flex items-center justify-center gap-1 bg-gold py-2.5 font-bold text-obsidian min-h-[44px] hover:bg-gold-light"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {t("核准執行", "Approve")}
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            <JobExecutionFeed
              onOpenReviewFallback={() => setActiveMobileTab("review")}
            />
          </div>
        )}

        {activeMobileTab === "replication" && (
          <div className="flex h-full flex-col">
            <div className="grid grid-cols-3 border-b border-stroke bg-surface text-xs shrink-0">
              {(
                [
                  ["analyze", t("1. 拆解", "1. Import")],
                  ["results", `${t("2. 分鏡圖", "2. Shots")} (${analyses.length})`],
                  ["assets", `${t("3. 資產", "3. Assets")} (${manifest?.assets.length ?? 0})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRepSubTab(k)}
                  className={`py-2.5 font-semibold transition-colors ${
                    repSubTab === k
                      ? "border-b-2 border-gold text-gold"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 text-xs">
              {repSubTab === "analyze" && (
                <>
                  {/* 手機一鍵貼上剪貼簿連結（iOS 無 Share Target 零阻力替代） */}
                  <button
                    type="button"
                    onClick={() => void handlePasteClipboardAndFill()}
                    className="chamfer-sm flex w-full items-center justify-center gap-2 border border-gold-border bg-gold/15 py-3.5 text-sm font-bold text-gold-light min-h-[48px] hover:bg-gold/25 transition-colors"
                  >
                    <ClipboardPaste className="h-4 w-4 text-gold" />
                    {t("貼上剪貼簿影片連結", "Paste Video Link from Clipboard")}
                  </button>

                  <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2.5">
                    <div className="font-bold text-ink flex items-center gap-1.5">
                      <Link2 className="h-4 w-4 text-gold" />
                      {t("貼上影片連結自動拆鏡", "Paste Video Link to Auto-Breakdown")}
                    </div>
                    <input
                      value={sourceUrl}
                      onChange={(e) => setSourceUrl(e.target.value)}
                      placeholder={t("https://...（支援抖音／B站／YouTube）", "https://... (YouTube, Bilibili, Douyin, etc.)")}
                      className="w-full border border-stroke bg-obsidian px-3 py-2.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={busyRep || !sourceUrl.trim()}
                      onClick={() => void handleAnalyzeUrl(sourceUrl)}
                      className="chamfer-sm flex w-full items-center justify-center gap-2 bg-gold py-3 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 min-h-[44px] transition-colors"
                    >
                      {busyRep && <Loader2 className="h-4 w-4 animate-spin" />}
                      {t("開始下載並自動影片拆解", "Download & Start Video Breakdown")}
                    </button>
                  </div>

                  <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2">
                    <div className="font-bold text-ink flex items-center gap-1.5">
                      <Upload className="h-4 w-4 text-gold" />
                      {t("上傳手機本地影片（.mp4 / .mov）", "Upload Local Video (.mp4 / .mov)")}
                    </div>
                    <label className="flex cursor-pointer items-center justify-center border border-dashed border-stroke bg-obsidian py-6 text-zinc-300 hover:border-gold-border hover:text-gold transition-colors">
                      {busyRep
                        ? t("處理中...", "Processing...")
                        : t("點擊選擇手機相簿影片", "Tap to Choose Video from Device")}
                      <input
                        type="file"
                        accept="video/*"
                        disabled={busyRep}
                        onChange={handleUploadVideo}
                        className="hidden"
                      />
                    </label>
                  </div>
                </>
              )}

              {repSubTab === "results" && (
                <div className="space-y-3">
                  {analyses.length === 0 ? (
                    <div className="chamfer-card border border-dashed border-stroke py-12 text-center text-zinc-500">
                      {t("尚無影片拆解紀錄。", "No video breakdowns yet.")}
                    </div>
                  ) : (
                    analyses.map((a) => (
                      <div
                        key={a.analysisId}
                        className="chamfer-card border border-stroke bg-panel p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-ink truncate">
                            {a.sourceFileName}
                          </div>
                          <span className="font-mono-tech text-gold shrink-0">
                            {a.shots.length} {t("鏡", "shots")} · {a.meta.durationSec}s
                          </span>
                        </div>
                        {a.audioTrackUrl && (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1 text-[11px] text-zinc-400">
                              <Music className="h-3.5 w-3.5 text-zinc-200" /> {t("分離音軌", "Extracted Audio Track")}
                            </div>
                            <audio src={a.audioTrackUrl} controls className="w-full h-9" />
                          </div>
                        )}
                        {a.contactSheets.map((g) => (
                          <div key={g.index} className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-zinc-400">
                              <span className="inline-flex items-center gap-1">
                                <Grid2x2 className="h-3.5 w-3.5 text-gold" />
                                {t("2x2 拼圖", "2x2 Sheet")} #{g.index}
                              </span>
                              <span className="text-[10px] text-gold">{t("點擊放大檢視", "Tap to Zoom")}</span>
                            </div>
                            {brokenThumbs[g.httpUrl] ? (
                              <div className="flex h-36 w-full items-center justify-center border border-dashed border-stroke bg-obsidian text-[11px] text-zinc-400">
                                {t("2x2 拼圖暫時無法載入", "2x2 sheet preview unavailable")}
                              </div>
                            ) : (
                              <img
                                src={g.httpUrl}
                                alt={`Grid ${g.index}`}
                                loading="lazy"
                                onError={() =>
                                  setBrokenThumbs((prev) => ({
                                    ...prev,
                                    [g.httpUrl]: true,
                                  }))
                                }
                                onClick={() =>
                                  openLightbox({
                                    url: g.httpUrl,
                                    title: `${a.sourceFileName} · ${t("2x2 拼圖", "2x2 Sheet")} #${g.index}`,
                                    subtitle: g.shotIndices?.length
                                      ? `${t("涵蓋鏡次：", "Shots: ")}${g.shotIndices.join(", ")}`
                                      : undefined,
                                  })
                                }
                                className="w-full border border-stroke cursor-zoom-in hover:border-gold transition-colors"
                              />
                            )}
                          </div>
                        ))}
                        <div className="flex flex-wrap items-center gap-2">
                          {videoPresets.length > 0 && (
                            <select
                              value={videoPresetId}
                              onChange={(e) => setVideoPresetId(e.target.value)}
                              className="flex-1 border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink"
                            >
                              {videoPresets.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {getPresetDisplayName(p, isEn)}
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            disabled={busyRep || !currentProjectId}
                            onClick={async () => {
                              if (!currentProjectId) return;
                              setBusyRep(true);
                              try {
                                const res = await api.buildCanvasFromAnalysis(
                                  currentProjectId,
                                  a.analysisId,
                                  {
                                    expectedRevision: revision,
                                    episodeId: currentEpisodeId,
                                    includeImageNodes: false,
                                    includeVideoNodes: true,
                                    defaultVideoPresetId: videoPresetId,
                                  }
                                );
                                await refreshProject(currentProjectId, true);
                                pushToast(
                                  "success",
                                  t(
                                    `已展開 ${res.createdNodeIds.length} 個畫布節點！`,
                                    `Built ${res.createdNodeIds.length} canvas nodes!`
                                  )
                                );
                                setActiveMobileTab("canvas");
                              } catch (err) {
                                pushToast("error", err instanceof Error ? err.message : String(err));
                              } finally {
                                setBusyRep(false);
                              }
                            }}
                            className="chamfer-sm inline-flex items-center justify-center gap-1.5 bg-gold px-3.5 py-2.5 font-bold text-obsidian hover:bg-gold-light min-h-[44px] transition-colors"
                          >
                            <Wand2 className="h-4 w-4" />
                            {t("展開畫布", "Build Canvas")}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {repSubTab === "assets" && (
                <div className="space-y-3">
                  {/* 子切換：Renoise 雲端素材庫 vs 本地 JSON 對照表與已註冊清單 */}
                  <div className="grid grid-cols-2 gap-1.5 border border-stroke bg-surface p-1">
                    <button
                      type="button"
                      onClick={() => setAssetSubView("renoise")}
                      className={`chamfer-sm py-2 text-xs font-semibold transition-colors border ${
                        assetSubView === "renoise"
                          ? "border-gold-border bg-gold/15 text-gold"
                          : "border-transparent text-zinc-400"
                      }`}
                    >
                      {t("☁️ Renoise 雲端庫", "☁️ Renoise Cloud")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssetSubView("local")}
                      className={`chamfer-sm py-2 text-xs font-semibold transition-colors border ${
                        assetSubView === "local"
                          ? "border-stroke bg-panel-high text-ink"
                          : "border-transparent text-zinc-400"
                      }`}
                    >
                      {t("📦 本地資產", "📦 Local Assets")} ({manifest?.assets.length ?? 0})
                    </button>
                  </div>

                  {assetSubView === "renoise" ? (
                    <RenoiseMediaBrowser compact />
                  ) : (
                    <>
                      <div className="chamfer-card border border-stroke bg-panel p-3.5 space-y-2">
                        <div className="flex items-center gap-1.5 font-bold text-gold">
                          <FileJson className="h-4 w-4" />
                          {t("匯入 Renoise 素材對照表（JSON）", "Import Renoise Asset Map (JSON)")}
                        </div>
                        <textarea
                          rows={4}
                          value={renoiseMapText}
                          onChange={(e) => setRenoiseMapText(e.target.value)}
                          placeholder='{ "characters": { "C01_Hero": "material:100001" } }'
                          className="w-full border border-stroke bg-obsidian p-2.5 font-mono-tech text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={busyRep || !renoiseMapText.trim() || !currentProjectId}
                          onClick={async () => {
                            if (!currentProjectId) return;
                            setBusyRep(true);
                            try {
                              const parsed = JSON.parse(renoiseMapText) as Record<string, unknown>;
                              const res = await api.importRenoiseMap(
                                currentProjectId,
                                parsed,
                                true,
                                currentEpisodeId
                              );
                              await refreshProject(currentProjectId, true);
                              setRenoiseMapText("");
                              pushToast(
                                "success",
                                t(
                                  `成功匯入 ${res.importedCount} 筆 Renoise 資產！`,
                                  `Imported ${res.importedCount} Renoise assets!`
                                )
                              );
                            } catch (err) {
                              pushToast("error", err instanceof Error ? err.message : String(err));
                            } finally {
                              setBusyRep(false);
                            }
                          }}
                          className="chamfer-sm w-full bg-gold py-2.5 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
                        >
                          {t("匯入對照表", "Import Map")}
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-semibold text-zinc-300">
                          {t("已註冊資產", "Registered Assets")} ({manifest?.assets.length ?? 0})
                        </div>
                        {(manifest?.assets ?? []).map((a) => (
                          <div
                            key={a.assetId}
                            className="chamfer-sm flex items-center justify-between border border-stroke bg-panel px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-ink">{a.label}</div>
                              <div className="font-mono-tech text-[10px] text-zinc-400">
                                {a.assetRole}{" "}
                                {a.externalRefs?.renoiseMaterialId ? (
                                  <span className="text-gold">
                                    · @{a.externalRefs.renoiseMaterialId}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 第 4 格：Pipeline-First 成片審片流（嚴禁掛載 <video>，點卡才進 21:9 審片室） */}
        {activeMobileTab === "review" && (
          <div className="flex h-full flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stroke bg-surface/95 px-3 py-2.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <div className="inline-flex border border-stroke bg-obsidian p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setTakeScope("episode")}
                    className={`chamfer-sm px-2.5 py-1 font-semibold transition-colors ${
                      takeScope === "episode"
                        ? "bg-signal text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {t("本集", "Episode")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTakeScope("all")}
                    className={`chamfer-sm px-2.5 py-1 font-semibold transition-colors ${
                      takeScope === "all"
                        ? "bg-signal text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {t("全專案", "All")}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={loadingTakes}
                  onClick={() => void loadPipelineTakes()}
                  title={t("重新整理成片列表", "Refresh Takes")}
                  className="chamfer-sm border border-stroke bg-panel p-2 text-zinc-300 hover:border-gold-border hover:text-gold disabled:opacity-40 transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingTakes ? "animate-spin" : ""}`} />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setProductionModalOpen(true, "assembly")}
                  className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-3 py-1.5 text-xs font-bold text-obsidian hover:bg-gold-light min-h-[36px] transition-colors"
                >
                  <Film className="h-3.5 w-3.5" />
                  {t("串片匯出 MP4", "Export MP4")}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMobileTab("canvas")}
                  className="chamfer-sm inline-flex items-center gap-1.5 border border-gold-border bg-gold/15 px-2.5 py-1.5 text-xs font-bold text-gold-light hover:bg-gold/25 min-h-[36px] transition-colors"
                >
                  <MapIcon className="h-3.5 w-3.5 text-gold" />
                  {t("畫布", "Canvas")}
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
              {loadingTakes && pipelineTakes.length === 0 ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-gold" />
                  {t("正在讀取成片審片流...", "Loading takes...")}
                </div>
              ) : pipelineTakes.length === 0 ? (
                <div className="chamfer-card border border-dashed border-stroke bg-panel/50 px-4 py-14 text-center space-y-3">
                  <Clapperboard className="mx-auto h-8 w-8 text-gold" />
                  <div className="text-sm font-bold text-ink">
                    {takeScope === "episode"
                      ? t("本集尚無生成的成片版本", "No rendered takes in this episode yet")
                      : t("本專案尚無生成的成片版本", "No rendered takes in this project yet")}
                  </div>
                  <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
                    {t(
                      "可先在「靈感」完成分鏡與完整提示詞並展開至畫布，或切到無限畫布送出生圖／生片任務，成品會自動匯聚至此。",
                      "Build your storyboard & prompts in Ideas, or run nodes on the Infinite Canvas — finished takes appear here automatically."
                    )}
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setActiveMobileTab("ideas")}
                      className="chamfer-sm bg-gold px-3.5 py-2 text-xs font-bold text-obsidian hover:bg-gold-light"
                    >
                      {t("前往靈感編導", "Go to Ideas")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveMobileTab("canvas")}
                      className="chamfer-sm border border-stroke bg-panel px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-gold-border hover:text-gold"
                    >
                      {t("開啟無限畫布", "Open Canvas")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {pipelineTakes.map((item) => {
                    const { take } = item;
                    const posterSrc =
                      take.thumbUrl || (take.mediaType === "image" ? take.httpUrl : undefined);
                    return (
                      <button
                        key={`${item.episodeId}:${item.nodeId}:${take.takeId}`}
                        type="button"
                        onClick={() =>
                          openReviewRoom({
                            projectId: item.projectId,
                            episodeId: item.episodeId,
                            episodeName: item.episodeName,
                            nodeId: item.nodeId,
                            nodeLabel: item.nodeLabel,
                            originMeta: item.originMeta,
                            take,
                          })
                        }
                        className="chamfer-card parallax-card group flex flex-col overflow-hidden border border-stroke bg-panel text-left transition-all hover:border-gold-border active:scale-[0.99]"
                      >
                        {/* 靜態 poster／圖示區（嚴禁掛載 <video> 防偷吃行動流量） */}
                        <div className="relative aspect-[21/9] w-full bg-black overflow-hidden border-b border-stroke">
                          {posterSrc && !brokenThumbs[posterSrc] ? (
                            <img
                              src={posterSrc}
                              alt={take.takeId}
                              loading="lazy"
                              onError={() =>
                                setBrokenThumbs((prev) => ({
                                  ...prev,
                                  [posterSrc]: true,
                                }))
                              }
                              className="parallax-card-media h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-obsidian text-zinc-400">
                              {take.mediaType === "audio" ? (
                                <Music className="h-6 w-6 text-zinc-200" />
                              ) : take.mediaType === "image" ? (
                                <ImageIcon className="h-6 w-6 text-zinc-200" />
                              ) : (
                                <Film className="h-6 w-6 text-gold" />
                              )}
                              <span className="text-[11px] text-zinc-400">
                                {t("點擊進入 21:9 審片室檢視", "Tap to open 21:9 Review Room")}
                              </span>
                            </div>
                          )}

                          {/* 中央播放徽章（影片類型） */}
                          {take.mediaType === "video" && (
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/10 transition-colors">
                              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/80 text-[#D4BA82] border border-[#B3924D]/70 shadow-lg">
                                <Play className="h-4 w-4 fill-[#D4BA82] ml-0.5" />
                              </span>
                            </div>
                          )}

                          {/* 左上角精選與集數徽章（固定深底淺字，不隨淺色模式反黑） */}
                          <div className="parallax-card-float absolute top-2 left-2 flex flex-wrap items-center gap-1">
                            {item.selected && (
                              <span className="inline-flex items-center gap-0.5 rounded-sm bg-[#B3924D] px-1.5 py-0.5 text-[10px] font-bold text-[#0A0A0C]">
                                <Star className="h-2.5 w-2.5 fill-[#0A0A0C]" />
                                {t("精選", "Pick")}
                              </span>
                            )}
                            <span className="rounded-sm bg-black/80 px-1.5 py-0.5 text-[10px] text-[#F3F3F4] border border-white/15">
                              {formatDefaultEpisodeName(item.episodeName, isEn)}
                            </span>
                            {item.originMeta?.clipId && (
                              <span className="rounded-sm border border-[#B3924D]/70 bg-black/85 px-1.5 py-0.5 font-mono-tech text-[10px] text-[#D4BA82]">
                                {item.originMeta.clipId}
                              </span>
                            )}
                          </div>

                          {/* 右下角規格與費用膠囊 */}
                          <div className="parallax-card-float absolute bottom-2 right-2 flex items-center gap-1 font-mono-tech text-[10px]">
                            {take.resolution && (
                              <span className="rounded-sm bg-black/80 px-1.5 py-0.5 text-[#F3F3F4] border border-white/15">
                                {take.resolution}
                              </span>
                            )}
                            {typeof take.durationSec === "number" && (
                              <span className="rounded-sm bg-black/80 px-1.5 py-0.5 text-[#F3F3F4] border border-white/15">
                                {take.durationSec}s
                              </span>
                            )}
                            {typeof take.costCredits === "number" ? (
                              <span className="rounded-sm bg-[#B3924D] px-1.5 py-0.5 font-bold text-[#0A0A0C]">
                                {take.costCredits} {t("積分", "pts")}
                              </span>
                            ) : typeof take.costUsd === "number" ? (
                              <span className="rounded-sm bg-[#B3924D] px-1.5 py-0.5 font-bold text-[#0A0A0C]">
                                ${take.costUsd.toFixed(2)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* 卡片資訊底部 */}
                        <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                          <div className="min-w-0">
                            <div className="truncate font-bold text-ink">
                              {item.nodeLabel}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 font-mono-tech">
                              <span className="text-gold">{take.takeId}</span>
                              {take.modelId && (
                                <span className="truncate max-w-[140px]" title={take.modelId}>
                                  · {resolveFriendlyModelName(presets, take.modelId, undefined, isEn)}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="chamfer-sm shrink-0 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-bold text-gold-light">
                            {t("21:9 審片 →", "21:9 Review →")}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 第 4 格畫布逃生門：按需 React.lazy 載入 React Flow，頂部保留返回成片審片流 */}
        {activeMobileTab === "canvas" && (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-stroke bg-surface/95 px-3 py-2 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setActiveMobileTab("review")}
                className="chamfer-sm inline-flex items-center gap-1.5 border border-gold-border bg-gold/15 px-3 py-1.5 font-bold text-gold-light hover:bg-gold hover:text-obsidian min-h-[36px] transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {t("返回成片審片流", "Back to Review")}
              </button>
              <span className="truncate font-mono-tech text-[11px] text-gold">
                {t("無限畫布", "Canvas")} · {activeEpisodeName}
              </span>
            </div>

            <div className="relative flex-1 min-h-0">
              <LazyChunkErrorBoundary>
                <React.Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin text-gold" />
                      {t("正在按需載入無限節點畫布...", "Loading Infinite Node Canvas...")}
                    </div>
                  }
                >
                  <LazyDesktopCanvasView embeddedInMobile />
                </React.Suspense>
              </LazyChunkErrorBoundary>
            </div>
          </div>
        )}
        </div>
      </main>

      {/* 底部 4 主分頁列（黑金機密終端版｜虛擬鍵盤彈出時自動隱藏防遮字，補 safe-area-inset-bottom） */}
      {!keyboardOpen && (
        <nav className="z-30 grid grid-cols-4 border-t border-stroke bg-surface/95 backdrop-blur pb-[env(safe-area-inset-bottom)] text-[11px] shrink-0">
          <button
            type="button"
            onClick={() => setActiveMobileTab("ideas")}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-2.5 min-h-[54px] transition-colors ${
              activeMobileTab === "ideas" ? "text-gold font-bold" : "text-zinc-400"
            }`}
          >
            {hasActiveRun ? (
              <Loader2 className="h-5 w-5 animate-spin text-gold" />
            ) : (
              <Lightbulb className="h-5 w-5" />
            )}
            <span>{t("靈感", "Ideas")}</span>
            {hasPendingDiff && (
              <span className="absolute top-1.5 right-4 h-2 w-2 rounded-full bg-gold" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveMobileTab("approvals")}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-2.5 min-h-[54px] transition-colors ${
              activeMobileTab === "approvals"
                ? "text-gold font-bold"
                : pendingApprovals.length > 0 || activeJobs.length > 0
                ? "text-gold-light"
                : "text-zinc-400"
            }`}
          >
            {activeJobs.length > 0 && pendingApprovals.length === 0 ? (
              <Loader2 className="h-5 w-5 animate-spin text-gold" />
            ) : (
              <ShieldAlert
                className={`h-5 w-5 ${pendingApprovals.length > 0 ? "animate-pulse" : ""}`}
              />
            )}
            <span>
              {activeJobs.length > 0 && pendingApprovals.length === 0
                ? `${t("生成中", "Running")} (${activeJobs.length})`
                : `${t("扣費核准", "Approve")} (${pendingApprovals.length})`}
            </span>
            {activeJobs.length > 0 && pendingApprovals.length > 0 && (
              <span className="absolute top-1.5 right-3.5 h-2 w-2 rounded-full bg-gold animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveMobileTab("replication")}
            className={`flex flex-col items-center justify-center gap-0.5 py-2.5 min-h-[54px] transition-colors ${
              activeMobileTab === "replication" ? "text-gold font-bold" : "text-zinc-400"
            }`}
          >
            <Film className="h-5 w-5" />
            <span>{t("影片拆解", "Breakdown")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveMobileTab("review")}
            className={`flex flex-col items-center justify-center gap-0.5 py-2.5 min-h-[54px] transition-colors ${
              activeMobileTab === "review" || activeMobileTab === "canvas"
                ? "text-gold font-bold"
                : "text-zinc-400"
            }`}
          >
            <Clapperboard className="h-5 w-5" />
            <span>{t("成片審片", "Review")}</span>
          </button>
        </nav>
      )}

      {/* 設定 Bottom Sheet（語言 / 雙模式配色 / 顯示模式 / 雙平台餘額 / 人工核准 / 推播） */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88dvh] overflow-y-auto border-t border-gold-border bg-surface p-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-3.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-ink">
                {t("創作工具與工作台設定", "Creative Tools & Settings")}
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="chamfer-sm border border-stroke bg-panel p-1 text-zinc-400 hover:border-gold-border hover:text-gold"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* 區塊 1：創作工具箱 */}
            <div className="space-y-2 border-b border-stroke pb-3.5">
              <div className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-gold">
                {t("創作工具箱", "Creative Tools")}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setStyleModalOpen(true);
                }}
                className="chamfer-sm flex w-full items-center justify-between gap-2 border border-gold-border bg-gold/10 px-3 py-2.5 text-left hover:bg-gold/20 transition-colors"
              >
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 font-bold text-gold">
                    <Film className="h-4 w-4 shrink-0" />
                    <span>{t("電影風格 × 鏡頭預覽庫", "Visual Style & Camera Library")}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink">
                    {activeStyle?.activeFilmLook ? (
                      <span className="inline-flex items-center gap-1">
                        <Lock className="h-3 w-3 text-gold shrink-0" />
                        {isEn && activeStyle.activeFilmLook.enName
                          ? activeStyle.activeFilmLook.enName
                          : activeStyle.activeFilmLook.name}
                        {(activeStyle.activeCameraStyles.length ?? 0) > 0
                          ? `${t(" ＋ ", " + ")}${activeStyle.activeCameraStyles.length} ${t("種運鏡", "motions")}`
                          : ""}
                      </span>
                    ) : (activeStyle?.activeCameraStyles.length ?? 0) > 0 ? (
                      t(
                        `已鎖定 ${activeStyle?.activeCameraStyles.length} 種主力運鏡（點擊選影調）`,
                        `${activeStyle?.activeCameraStyles.length} camera motions locked (pick a film look)`
                      )
                    ) : (
                      t(
                        "視覺預覽 34 套實拍／動漫風格 × 32 種動態運鏡",
                        "Browse 34 film/anime looks × 32 animated camera motions"
                      )
                    )}
                  </div>
                </div>
                <span className="shrink-0 font-mono-tech text-[11px] font-bold text-gold">
                  {t("開啟 →", "Open →")}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setProductionModalOpen(true, "composite");
                }}
                className="chamfer-sm flex w-full items-center justify-between gap-2 border border-gold-border bg-gold/10 px-3 py-2.5 text-left hover:bg-gold/20 transition-colors"
              >
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 font-bold text-gold">
                    <Wand2 className="h-4 w-4 shrink-0" />
                    <span>{t("製片工坊（合圖 ＆ 串片）", "Production Studio (Composite & Export)")}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink">
                    {t(
                      "角色道具多圖合圖 · 免費單集串片匯出 MP4",
                      "Character & prop compositor · Free episode MP4 assembler"
                    )}
                  </div>
                </div>
                <span className="shrink-0 font-mono-tech text-[11px] font-bold text-gold">
                  {t("開啟 →", "Open →")}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setTemplateModalOpen(true);
                }}
                className="chamfer-sm flex w-full items-center justify-between border border-stroke bg-panel px-3 py-2.5 font-semibold text-ink hover:border-gold-border hover:text-gold transition-colors"
              >
                <span>{t("工作流範本庫（8 套電影範本）", "Workflow Templates (8 Ready Presets)")}</span>
                <span className="font-mono-tech text-[11px] text-gold">{t("開啟 →", "Open →")}</span>
              </button>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newProjectTitle.trim()) return;
                  await createNewProject(newProjectTitle.trim());
                  setNewProjectTitle("");
                  setSettingsOpen(false);
                }}
                className="flex gap-2 pt-0.5"
              >
                <input
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder={t("建立新專案名稱...", "New project title...")}
                  className="flex-1 border border-stroke bg-obsidian px-3 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newProjectTitle.trim()}
                  className="chamfer-sm inline-flex items-center gap-1 bg-gold px-3.5 py-2 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" />
                  {t("新建", "Create")}
                </button>
              </form>
            </div>

            {/* 區塊 2：外觀與檢視 */}
            <div className="space-y-2.5 border-b border-stroke pb-3.5">
              <div className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {t("外觀與檢視", "Appearance & Layout")}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">
                  {t("介面語言（Language）", "Interface Language")}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setUiLang("en")}
                    className={`chamfer-sm border py-2 font-semibold transition-colors ${
                      isEn
                        ? "border-gold bg-gold/15 text-gold-light"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => setUiLang("zh-TW")}
                    className={`chamfer-sm border py-2 font-semibold transition-colors ${
                      !isEn
                        ? "border-gold bg-gold/15 text-gold-light"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                    }`}
                  >
                    繁體中文
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">
                  {t("介面配色主題（黑白灰 × 拉絲暗金）", "Theme (Monochrome × Brushed Gold)")}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setUiTheme("dark")}
                    className={`chamfer-sm flex items-center justify-center gap-1.5 border py-2.5 font-semibold transition-colors ${
                      uiTheme === "dark"
                        ? "border-gold bg-gold/15 text-gold-light"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5" />
                    {t("深黑暗金（預設）", "Dark Obsidian Gold")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUiTheme("light")}
                    className={`chamfer-sm flex items-center justify-center gap-1.5 border py-2.5 font-semibold transition-colors ${
                      uiTheme === "light"
                        ? "border-gold bg-gold/15 text-gold-light"
                        : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5" />
                    {t("淺白暗金", "Light Alabaster Gold")}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">
                  {t(
                    "顯示模式（摺疊機外螢幕↔內螢幕自動無縫切換，亦可手動鎖定）",
                    "Layout Mode (Auto mobile/foldable ↔ full desktop canvas)"
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["auto", t("自動偵測", "Auto")],
                      ["mobile", t("鎖定行動版", "Mobile Shell")],
                      ["desktop", t("鎖定完整畫布", "Full Canvas")],
                    ] as Array<[DisplayModePref, string]>
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setDisplayMode(m);
                        setSettingsOpen(false);
                      }}
                      className={`chamfer-sm border py-2.5 font-semibold transition-colors ${
                        displayMode === m
                          ? "border-gold bg-gold/15 text-gold-light"
                          : "border-stroke bg-panel text-zinc-300 hover:border-gold-border"
                      }`}
                    >
                      {m === "desktop" && <Monitor className="mx-auto mb-0.5 h-3.5 w-3.5" />}
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 區塊 3：安全、平台連線與通知 */}
            <div className="space-y-2.5">
              <div className="font-mono-tech text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                {t("安全、連線與手機通知", "Safety, Connections & Alerts")}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setPlatformsModalOpen(true);
                }}
                className="chamfer-sm flex w-full items-center justify-center gap-1.5 border border-gold-border bg-gold/10 py-2.5 font-semibold text-gold-light hover:bg-gold/20 transition-colors"
              >
                <CircularBalanceIcon
                  veniceActive={veniceConnected}
                  renoiseActive={Boolean(renoiseStatus?.connected)}
                  className="h-4 w-4 shrink-0"
                />
                {t("雙平台連線與即時餘額", "Provider Connections & Balances")}
              </button>

              <button
                type="button"
                onClick={async () => {
                  if (!currentProjectId || !projectMeta) return;
                  const next = !projectMeta.settings.requireApprovalForPaidRuns;
                  await api.updateSettings(currentProjectId, { requireApprovalForPaidRuns: next });
                  await refreshProject(currentProjectId, true);
                  pushToast(
                    "info",
                    next
                      ? t("付費人工核准閘門已開啟", "Cost-approval gate enabled")
                      : t("付費人工核准閘門已關閉", "Cost-approval gate disabled")
                  );
                }}
                className={`chamfer-sm flex w-full items-center justify-center gap-1.5 border py-2.5 font-semibold transition-colors ${
                  projectMeta?.settings.requireApprovalForPaidRuns
                    ? "border-gold-border bg-gold/10 text-gold-light"
                    : "border-stroke bg-panel text-zinc-300"
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                {t("AI 代理扣費前先經我核准：", "Require My Approval Before Paid Runs: ")}
                {projectMeta?.settings.requireApprovalForPaidRuns
                  ? t("ON（安全）", "ON (Safe)")
                  : "OFF"}
              </button>

              {/* 手機直達通知開關與測試按鈕 */}
              {currentProjectId && projectMeta && (
                <div className="chamfer-card border border-stroke bg-panel p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                      <Bell className="h-4 w-4 text-gold" />
                      {t("手機進度通知（Telegram / Webhook）", "Mobile Push Alerts (Telegram / Webhook)")}
                    </span>
                    <button
                      type="button"
                      disabled={busyTg}
                      onClick={async () => {
                        const next = !projectMeta.settings.telegramNotifyEnabled;
                        setBusyTg(true);
                        try {
                          await api.updateSettings(currentProjectId, {
                            telegramNotifyEnabled: next,
                          });
                          await refreshProject(currentProjectId, true);
                          pushToast(
                            "info",
                            next
                              ? t(
                                  "已開啟手機進度通知（審核／成片／分鏡完成）",
                                  "Mobile push alerts enabled (approvals, renders & storyboards)"
                                )
                              : t("已關閉本專案手機通知", "Mobile push alerts turned off")
                          );
                        } catch (err) {
                          pushToast("error", err instanceof Error ? err.message : String(err));
                        } finally {
                          setBusyTg(false);
                        }
                      }}
                      className={`chamfer-sm px-3 py-1 font-mono-tech text-[11px] font-bold transition-colors border ${
                        projectMeta.settings.telegramNotifyEnabled
                          ? "border-gold-border bg-gold/20 text-gold"
                          : "border-stroke bg-obsidian text-zinc-400"
                      }`}
                    >
                      {projectMeta.settings.telegramNotifyEnabled ? "● ON" : "○ OFF"}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span>
                      {t(
                        "免消耗 AI 額度，附帶直達核准／審片連結",
                        "Zero AI cost · direct links to Approve & Review"
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={testingTg}
                      onClick={async () => {
                        setTestingTg(true);
                        try {
                          const res = await api.testTelegramNotify(currentProjectId);
                          if (res.sent) {
                            pushToast(
                              "success",
                              t("已發送測試深層連結通知！", "Test push notification sent!")
                            );
                          } else {
                            pushToast("warn", res.skippedReason || t("測試推播未送出", "Test push skipped"));
                          }
                        } catch (err) {
                          pushToast("error", err instanceof Error ? err.message : String(err));
                        } finally {
                          setTestingTg(false);
                        }
                      }}
                      className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/10 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold/20 disabled:opacity-40 shrink-0 transition-colors"
                    >
                      <Send className="h-3 w-3" />
                      {testingTg ? t("發送中...", "Sending...") : t("測試通知", "Send Test")}
                    </button>
                  </div>
                </div>
              )}

              <div
                className="flex items-center justify-between border border-stroke bg-obsidian px-3 py-2 text-[11px] text-zinc-400"
                title={t(
                  `即時同步狀態 · 畫布版次 #${revision}`,
                  `Real-time sync status · Canvas revision #${revision}`
                )}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Radio
                    className={`h-3.5 w-3.5 ${sseConnected ? "text-gold" : "text-signal"}`}
                  />
                  {t("即時同步狀態：", "Live Sync: ")}
                  {sseConnected ? t("已連線", "Connected") : t("重連中", "Reconnecting")}
                </span>
                <span className="font-mono-tech text-[10px] text-zinc-400">v{revision}</span>
              </div>
            </div>

            <div className="border border-stroke bg-obsidian p-2.5 text-[11px] text-zinc-400 leading-relaxed">
              💡{" "}
              <strong className="text-gold">
                {t("手機安裝 PWA 建議", "Install Mobile PWA Tip")}
              </strong>
              {t("：", ": ")}
              {t(
                "Android（手機／摺疊機）請使用 Chrome →「安裝應用程式」即可啟用全螢幕與系統分享選單；iOS 請用 Safari「加入主畫面」。",
                "On Android (phones & foldables), use Chrome → 'Install app' for fullscreen & Share Target; on iOS, use Safari → 'Add to Home Screen'."
              )}
            </div>
          </div>
        </div>
      )}

      {/* 自建 LIVE 切換確認 Bottom Sheet（零 window.confirm） */}
      {liveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3">
          <div className="chamfer-card signal-border-glow w-full max-w-md border border-signal bg-surface p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-signal-bright">
              {t("切換至 LIVE 正式扣費模式？", "Switch to LIVE Paid Mode?")}
            </div>
            <p className="text-zinc-300 leading-relaxed">
              {t(
                "切換後將真實呼叫 Venice AI / Renoise 生成圖片與影片並扣除餘額（想法演變純文字編導不受此開關影響；外部 Agent 送單仍受人工核准保護）。",
                "Image and video runs will call your configured Venice AI / Renoise APIs and spend real balance (Idea Evolution text engine is separate, and external AI Agent runs still require your approval)."
              )}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLiveConfirmOpen(false)}
                className="chamfer-sm border border-stroke py-2.5 text-zinc-300"
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleProviderMode("live")}
                className="chamfer-sm bg-signal py-2.5 font-bold text-white hover:bg-signal-bright"
              >
                {t("確認切換 LIVE", "Confirm LIVE")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 自建核准扣費二次確認 Bottom Sheet */}
      {confirmApproveJobId && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3">
          <div className="chamfer-card gold-border-glow w-full max-w-md border border-gold-border bg-surface p-4 space-y-3 text-xs">
            <div className="font-bold text-sm text-gold">
              {t("確認核准此付費生成任務？", "Approve Paid Generation Job?")}
            </div>
            <p className="text-zinc-300">
              {t("核准後將送出任務 ", "Approving will submit job ")}
              <code className="font-mono-tech text-gold-light">{confirmApproveJobId}</code>
              {t(" 執行並產生真實費用／積分消耗。", " for real paid generation.")}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmApproveJobId(null)}
                className="chamfer-sm border border-stroke py-2.5 text-zinc-300"
              >
                {t("返回檢查", "Back")}
              </button>
              <button
                type="button"
                disabled={busyApproveId === confirmApproveJobId}
                onClick={() => void handleApproveJob(confirmApproveJobId)}
                className="chamfer-sm inline-flex items-center justify-center gap-1.5 bg-gold py-2.5 font-bold text-obsidian hover:bg-gold-light disabled:opacity-60"
              >
                {busyApproveId === confirmApproveJobId && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                {busyApproveId === confirmApproveJobId
                  ? t("正在送出…", "Submitting...")
                  : t("確定核准執行", "Confirm & Run")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Android Web Share Target 確認 Bottom Sheet（嚴禁自動觸發 yt-dlp 下載！） */}
      {pendingSharePayload && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3">
          <div className="chamfer-card gold-border-glow w-full max-w-md border border-gold-border bg-surface p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm text-gold">
                {t("收到系統分享連結（尚未自動下載）", "Shared Link Received (Not Downloaded Yet)")}
              </span>
              <button
                type="button"
                onClick={() => setPendingSharePayload(null)}
                className="text-zinc-400 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border border-stroke bg-obsidian p-2.5 font-mono-tech text-[11px] text-zinc-200 break-all">
              {pendingSharePayload.url || pendingSharePayload.rawText}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {pendingSharePayload.url && (
                <button
                  type="button"
                  onClick={() => void handleShareToReplication()}
                  className="chamfer-sm bg-gold py-3 font-bold text-obsidian hover:bg-gold-light min-h-[44px]"
                >
                  {t("🎬 開始影片拆解", "🎬 Start Video Breakdown")}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleShareToIdeaDraft()}
                className="chamfer-sm border border-gold-border bg-panel py-3 font-bold text-gold-light hover:bg-gold/15 min-h-[44px]"
              >
                {t("💡 存入想法演變草稿", "💡 Save to Idea Draft")}
              </button>
            </div>
          </div>
        </div>
      )}

      <TemplateLibraryModal />
    </div>
  );
}
