import React from "react";
import { Loader2, Lock, RefreshCw, KeyRound } from "lucide-react";
import {
  establishAuthSession,
  getStudioAuthToken,
  setStudioAuthToken,
} from "./api";
import { useI18n } from "./i18n";
import { useStudioStore } from "./store";
import { useIdeaStore, type MobileTabId } from "./ideaStore";
import { MobileShell } from "./components/MobileShell";
import { ProjectSidebarDrawer } from "./components/ProjectSidebarDrawer";
import { PlatformsBalanceModal } from "./components/PlatformsBalanceModal";
import { StyleLibraryModal } from "./components/StyleLibraryModal";
import { ProductionStudioModal } from "./components/ProductionStudioModal";
import { ReviewRoomModal } from "./components/ReviewRoomModal";
import { ContactSheetLightbox } from "./components/ContactSheetLightbox";
import { LazyChunkErrorBoundary } from "./components/LazyChunkErrorBoundary";

const LazyDesktopCanvasView = React.lazy(() => import("./components/DesktopCanvasView"));

const IDEA_SSE_EVENTS = [
  "idea.updated",
  "idea.run.started",
  "idea.run.progress",
  "idea.run.chunk",
  "idea.run.heartbeat",
  "idea.run.completed",
  "idea.run.failed",
] as const;

export default function App() {
  const {
    currentProjectId,
    activeJobs,
    toasts,
    bootstrap,
    refreshProject,
    refreshVeniceStatus,
    refreshRenoiseStatus,
    setSseConnected,
    pushToast,
  } = useStudioStore();

  const {
    displayMode,
    setDisplayMode,
    setActiveMobileTab,
    setModalOpen,
    setPendingSharePayload,
    handleIdeaSseEvent,
    refreshCurrentBundle,
    refreshOfflineDrafts,
    loadProjectIdeas,
  } = useIdeaStore();

  const { t, toggleUiLang, lang } = useI18n();
  const [viewportWidth, setViewportWidth] = React.useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  const [sseReconnectKey, setSseReconnectKey] = React.useState(0);
  const [swUpdateWorker, setSwUpdateWorker] = React.useState<ServiceWorker | null>(null);
  const [authLocked, setAuthLocked] = React.useState(false);
  const [tokenInput, setTokenInput] = React.useState(() => getStudioAuthToken());

  React.useEffect(() => {
    const onAuthRequired = () => setAuthLocked(true);
    window.addEventListener("studio:auth-required", onAuthRequired);
    return () => window.removeEventListener("studio:auth-required", onAuthRequired);
  }, []);

  // 啟動初始化 ＋ 解析 URL 深層連結（優先支援不送往伺服器日誌的 #token= hash，並相容舊版 ?token= 即時從網址列抹除）與 Android Web Share Target
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashRaw = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;
    const hashParams = new URLSearchParams(hashRaw);
    const hashToken = hashParams.get("token");
    const queryToken = params.get("token");
    const initialToken = (hashToken || queryToken || "").trim();
    if (initialToken) {
      setStudioAuthToken(initialToken);
      setTokenInput(initialToken);
      hashParams.delete("token");
      params.delete("token");
      const nextQs = params.toString();
      const nextHash = hashParams.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${nextQs ? `?${nextQs}` : ""}${nextHash ? `#${nextHash}` : ""}`
      );
    }
    const modeParam = params.get("mode");
    const tabParam = params.get("tab") as MobileTabId | null;
    const ideaParam = params.get("ideaId");
    const approveJobParam = params.get("approveJob");
    const shareUrl = params.get("shareUrl") || "";
    const shareText = params.get("shareText") || "";
    const shareTitle = params.get("shareTitle") || "";

    if (modeParam === "mobile" || modeParam === "desktop" || modeParam === "auto") {
      setDisplayMode(modeParam);
    }
    if (tabParam && ["ideas", "approvals", "replication", "canvas", "review"].includes(tabParam)) {
      setActiveMobileTab(tabParam);
    } else if (approveJobParam) {
      setActiveMobileTab("approvals");
    }

    if (shareUrl || shareText || shareTitle) {
      const combined = `${shareUrl} ${shareText}`.trim();
      const urlMatch = combined.match(/https?:\/\/[^\s"'<>]+/i);
      setPendingSharePayload({
        url: urlMatch ? urlMatch[0] : "",
        title: shareTitle.trim(),
        rawText: shareText.trim(),
      });
      // 立刻清掉 URL 參數防止刷新重複彈出
      window.history.replaceState({}, "", window.location.pathname);
    }

    void bootstrap().then(() => {
      const pid = useStudioStore.getState().currentProjectId;
      if (pid && ideaParam) {
        void loadProjectIdeas(pid, ideaParam).then(() => {
          setModalOpen(true);
          setActiveMobileTab("ideas");
        });
      }
    });
  }, [
    bootstrap,
    setDisplayMode,
    setActiveMobileTab,
    setPendingSharePayload,
    loadProjectIdeas,
    setModalOpen,
  ]);

  // 追蹤螢幕寬度（手機 ~390px ↔ 摺疊機展開 ~800px 皆落在 <1024px 同一 MobileShell 樹，0 unmount！）
  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 監聽 SW 新版可用事件（柔和頂部條提示，絕不在打字時強刷）
  React.useEffect(() => {
    const handler = (ev: Event) => {
      const ce = ev as CustomEvent<{ worker?: ServiceWorker }>;
      if (ce.detail?.worker) setSwUpdateWorker(ce.detail.worker);
    };
    window.addEventListener("studio:sw-update-available", handler);
    return () => window.removeEventListener("studio:sw-update-available", handler);
  }, []);

  // M-P0-4：PWA 背景喚醒自癒（重建 SSE ＋ 補刷 Renoise OAuth ＋ 補刷想法演變進度與離線草稿）
  React.useEffect(() => {
    const recover = () => {
      if (authLocked || document.visibilityState === "hidden") return;
      setSseReconnectKey((k) => k + 1);
      refreshOfflineDrafts();
      void refreshVeniceStatus(false);
      void refreshRenoiseStatus(false);
      const pid = useStudioStore.getState().currentProjectId;
      if (pid) {
        void refreshProject(pid, true);
        void refreshCurrentBundle(pid);
      }
    };
    document.addEventListener("visibilitychange", recover);
    window.addEventListener("pageshow", recover);
    window.addEventListener("online", recover);
    return () => {
      document.removeEventListener("visibilitychange", recover);
      window.removeEventListener("pageshow", recover);
      window.removeEventListener("online", recover);
    };
  }, [authLocked, refreshProject, refreshVeniceStatus, refreshRenoiseStatus, refreshCurrentBundle, refreshOfflineDrafts]);

  // 統一單一專案 SSE：畫布事件與 idea.* 事件完全分流（透過同源 HttpOnly fsc_auth Cookie 認證，不在 URL 夾帶 token）
  React.useEffect(() => {
    if (!currentProjectId || authLocked) return;
    const es = new EventSource(
      `/api/projects/${encodeURIComponent(currentProjectId)}/events`
    );
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let balanceTimer: ReturnType<typeof setTimeout> | null = null;
    const onCanvasSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        void refreshProject(currentProjectId, true);
      }, 220);
    };

    const scheduleLiveBalanceRefresh = (provider?: string) => {
      if (balanceTimer) clearTimeout(balanceTimer);
      balanceTimer = setTimeout(() => {
        const st = useStudioStore.getState();
        if (provider === "venice" && st.veniceStatus?.configured) {
          void refreshVeniceStatus(true);
        } else if (provider === "renoise" && st.renoiseStatus?.connected) {
          void refreshRenoiseStatus(true);
        }
      }, 1500);
    };

    const onProjectUpdated = () => {
      onCanvasSync();
      void useStudioStore.getState().refreshProjectsList();
    };

    const onApproval = () => {
      onCanvasSync();
      const enNow = useStudioStore.getState().uiLang === "en";
      pushToast(
        "warn",
        enNow
          ? "New paid generation request awaiting approval — open the Approve tab to check continuity & confirm."
          : "收到來自外部 Agent 的待核准扣費請求，請前往「扣費核准」分頁檢查連戲並確認！"
      );
    };

    const resolveJobMeta = (
      evt: Event
    ): {
      label: string;
      error?: string;
      provider?: string;
      providerMode?: string;
    } => {
      try {
        const parsed: unknown = JSON.parse((evt as MessageEvent).data);
        if (!parsed || typeof parsed !== "object") return { label: "" };
        const payload = (parsed as { payload?: unknown }).payload;
        if (!payload || typeof payload !== "object") return { label: "" };
        const j = (payload as { job?: unknown }).job;
        if (!j || typeof j !== "object") return { label: "" };
        const rec = j as Record<string, unknown>;
        const nodeId = typeof rec.nodeId === "string" ? rec.nodeId : undefined;
        const jobId = typeof rec.jobId === "string" ? rec.jobId : undefined;
        const error = typeof rec.error === "string" ? rec.error : undefined;
        const provider =
          typeof rec.provider === "string" ? rec.provider : undefined;
        const providerMode =
          typeof rec.providerMode === "string" ? rec.providerMode : undefined;
        const nodeLabel = nodeId
          ? useStudioStore
              .getState()
              .nodes.find((n) => n.id === nodeId)
              ?.data.label?.trim()
          : undefined;
        return {
          label: nodeLabel || nodeId || jobId || "",
          error,
          provider,
          providerMode,
        };
      } catch {
        return { label: "" };
      }
    };

    const onJobCompleted = (evt: Event) => {
      onCanvasSync();
      const { label, provider, providerMode } = resolveJobMeta(evt);
      if (providerMode === "live") {
        scheduleLiveBalanceRefresh(provider);
      }
      const enNow = useStudioStore.getState().uiLang === "en";
      pushToast(
        "success",
        enNow
          ? `Clip finished${label ? ` (${label})` : ""} — ready in Review!`
          : `片段生成完成${label ? `「${label}」` : ""}！已自動匯入版本櫃，可前往審片查看。`
      );
    };

    const onJobFailed = (evt: Event) => {
      onCanvasSync();
      const { label, error } = resolveJobMeta(evt);
      const enNow = useStudioStore.getState().uiLang === "en";
      const safeBrief = error ? error.slice(0, 90) : "";
      pushToast(
        "error",
        enNow
          ? `Clip generation failed${label ? ` (${label})` : ""}${safeBrief ? `: ${safeBrief}` : ""}`
          : `片段生成失敗${label ? `「${label}」` : ""}${safeBrief ? `：${safeBrief}` : ""}`
      );
    };

    es.addEventListener("connected", () => setSseConnected(true));
    es.addEventListener("canvas.updated", onCanvasSync);
    es.addEventListener("asset.imported", onCanvasSync);
    es.addEventListener("analysis.completed", onCanvasSync);
    es.addEventListener("job.created", onCanvasSync);
    es.addEventListener("job.updated", onCanvasSync);
    es.addEventListener("job.completed", onJobCompleted);
    es.addEventListener("job.failed", onJobFailed);
    es.addEventListener("project.updated", onProjectUpdated);
    es.addEventListener("job.awaiting_approval", onApproval);

    for (const evName of IDEA_SSE_EVENTS) {
      es.addEventListener(evName, (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            payload?: Record<string, unknown>;
          };
          handleIdeaSseEvent(currentProjectId, evName, parsed.payload ?? {});
        } catch {
          // 忽略單幀解析異常
        }
      });
    }

    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      if (balanceTimer) clearTimeout(balanceTimer);
      es.close();
      setSseConnected(false);
    };
  }, [
    currentProjectId,
    authLocked,
    sseReconnectKey,
    refreshProject,
    refreshVeniceStatus,
    refreshRenoiseStatus,
    setSseConnected,
    pushToast,
    handleIdeaSseEvent,
  ]);

  // 有執行中生成任務時的輕量防卡死保底輪詢（每 8 秒僅在前景分頁同步一次，確保行動端短暫斷線也能即時更新進度）
  React.useEffect(() => {
    if (!currentProjectId || authLocked || activeJobs.length === 0) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshProject(currentProjectId, true);
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [currentProjectId, authLocked, activeJobs.length, refreshProject]);

  const useMobileShell =
    displayMode === "mobile" || (displayMode === "auto" && viewportWidth < 1024);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-obsidian text-ink">
      {/* 非侵入式 PWA 更新提示條（絕不在打字時強刷） */}
      {swUpdateWorker && (
        <div className="fixed top-2 left-1/2 z-[80] -translate-x-1/2 flex items-center gap-2 chamfer-sm border border-gold-border bg-surface/95 px-3.5 py-1.5 text-xs text-ink shadow-2xl backdrop-blur">
          <span className="h-1.5 w-1.5 bg-gold" />
          <span>{t("工作台有新版本可用", "A new studio update is ready")}</span>
          <button
            type="button"
            onClick={() => {
              useIdeaStore.getState().flushDraftsToStorage();
              swUpdateWorker.postMessage({ type: "SKIP_WAITING" });
              window.location.reload();
            }}
            className="inline-flex items-center gap-1 chamfer-sm bg-gold px-2.5 py-0.5 font-semibold text-obsidian hover:bg-gold-light"
          >
            <RefreshCw className="h-3 w-3" />
            {t("立即刷新", "Reload")}
          </button>
        </div>
      )}

      {useMobileShell ? (
        <MobileShell />
      ) : (
        <LazyChunkErrorBoundary>
          <React.Suspense
            fallback={
              <div className="flex h-full w-full items-center justify-center gap-2 text-xs text-zinc-400 obsidian-grid">
                <Loader2 className="h-5 w-5 animate-spin text-gold" />
                {t("正在載入 Free Studio Canvas 暗金工作台...", "Loading Free Studio Canvas...")}
              </div>
            }
          >
            <LazyDesktopCanvasView />
          </React.Suspense>
        </LazyChunkErrorBoundary>
      )}

      {/* 公網安全門鎖（當後端啟用 STUDIO_AUTH_TOKEN 且尚未解鎖時顯示） */}
      {authLocked && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-obsidian/95 p-4 backdrop-blur-md">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!tokenInput.trim()) return;
              setStudioAuthToken(tokenInput.trim());
              try {
                await establishAuthSession();
              } catch {
                setStudioAuthToken("");
                pushToast(
                  "error",
                  t(
                    "存取密碼無效，請確認與 .env 中的 STUDIO_AUTH_TOKEN 一致。",
                    "Invalid STUDIO_AUTH_TOKEN. Please double-check your .env file."
                  )
                );
                return;
              }
              setAuthLocked(false);
              await bootstrap();
              setSseReconnectKey((k) => k + 1);
            }}
            className="chamfer-card gold-border-glow w-full max-w-sm border border-gold-border bg-surface p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="chamfer-sm flex h-9 w-9 items-center justify-center border border-gold-border bg-gold/15 text-gold shrink-0">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-mono-tech text-[10px] tracking-widest text-gold uppercase">
                    FREE STUDIO CANVAS
                  </div>
                  <h2 className="text-sm font-bold text-ink">
                    {t("輸入工作台存取密碼鎖", "Unlock Studio Access")}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={toggleUiLang}
                className="chamfer-sm border border-stroke bg-panel px-2 py-1 font-mono-tech text-[10px] text-gold hover:border-gold-border"
              >
                {lang === "en" ? "繁中" : "EN"}
              </button>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {t(
                "本伺服器已啟用 STUDIO_AUTH_TOKEN 安全防護。輸入一次後會安全保存於本機瀏覽器。",
                "This host is protected by STUDIO_AUTH_TOKEN. Enter your token once to unlock this browser securely."
              )}
            </p>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
              <input
                type="password"
                autoFocus
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder={t(
                  "貼上 .env 中的 STUDIO_AUTH_TOKEN...",
                  "Paste STUDIO_AUTH_TOKEN from .env..."
                )}
                className="w-full chamfer-sm border border-stroke bg-obsidian pl-9 pr-3 py-2.5 text-base sm:text-xs font-mono-tech text-ink focus:border-gold focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!tokenInput.trim()}
              className="chamfer-sm w-full bg-gold py-2.5 text-xs font-bold text-obsidian hover:bg-gold-light disabled:opacity-40 transition-colors"
            >
              {t("解鎖並進入電影工作台", "Unlock & Enter Studio")}
            </button>
          </form>
        </div>
      )}

      {/* 桌機＆手機通用左上角滑出專案／集數側面欄 ＋ 統一雙平台餘額 ＋ 風格鏡頭庫 ＋ 暗金製片工坊 ＋ 21:9審片室 ＋ 拼圖燈箱 */}
      <ProjectSidebarDrawer />
      <PlatformsBalanceModal />
      <StyleLibraryModal />
      <ProductionStudioModal />
      <ReviewRoomModal />
      <ContactSheetLightbox />

      {/* 全域 Toast 通知（黑白灰 × 拉絲暗金 ＋ 錯誤暗酒紅微點） */}
      <div className="pointer-events-none fixed bottom-20 lg:bottom-4 right-3 sm:right-4 z-[90] flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-[88vw] sm:max-w-sm chamfer-sm border px-3.5 py-2.5 text-xs shadow-xl backdrop-blur flex items-start gap-2 ${
              t.tone === "error"
                ? "border-signal/80 bg-surface/95 text-ink"
                : t.tone === "warn"
                ? "border-gold-border bg-surface/95 text-gold-light"
                : t.tone === "success"
                ? "border-gold bg-panel/95 text-ink"
                : "border-stroke bg-surface/95 text-zinc-200"
            }`}
          >
            {t.tone === "error" && (
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-signal" />
            )}
            {t.tone === "success" && (
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-gold" />
            )}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
