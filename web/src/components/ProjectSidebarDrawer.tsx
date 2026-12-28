import React from "react";
import { DEFAULT_EPISODE_ID, type EpisodeMeta } from "@studio/shared";
import {
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Edit2,
  Film,
  FolderKanban,
  Layers,
  Lock,
  Plus,
  Send,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api";
import { formatDefaultEpisodeName, pickUiText, useI18n } from "../i18n";
import { useStudioStore } from "../store";

/**
 * 桌機＆手機通用「左上角滑出側面欄（ProjectSidebarDrawer — 黑金機密終端版）」
 * - 支援快速切換專案、建立新專案（零 window.prompt）
 * - 支援在當前專案下建立／切換／改名／刪除「集數／子集畫布（Episodes）」
 * - 同一專案共享全部人設／場景／音色 @material 資產，不同集數各自擁有獨立清爽的畫布！
 */
export function ProjectSidebarDrawer() {
  const {
    sidebarOpen,
    setSidebarOpen,
    projects,
    currentProjectId,
    projectMeta,
    episodes,
    currentEpisodeId,
    manifest,
    activeStyle,
    selectProject,
    selectEpisode,
    refreshProject,
    createNewProject,
    createEpisode,
    renameEpisode,
    deleteEpisode,
    setStyleModalOpen,
    setProductionModalOpen,
    pushToast,
  } = useStudioStore();
  const { t, isEn } = useI18n();

  const [newProjOpen, setNewProjOpen] = React.useState(false);
  const [newProjName, setNewProjName] = React.useState("");
  const [newEpOpen, setNewEpOpen] = React.useState(false);
  const [newEpName, setNewEpName] = React.useState("");
  const [copyAssets, setCopyAssets] = React.useState(false);
  const [renamingEpId, setRenamingEpId] = React.useState<string | null>(null);
  const [renameText, setRenameText] = React.useState("");
  const [confirmDeleteEpId, setConfirmDeleteEpId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [testingTg, setTestingTg] = React.useState(false);

  React.useEffect(() => {
    setNewEpOpen(false);
    setRenamingEpId(null);
    setConfirmDeleteEpId(null);
  }, [currentProjectId]);

  React.useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !renamingEpId) {
        setSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen, renamingEpId, setSidebarOpen]);

  if (!sidebarOpen) return null;

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim() || busy) return;
    setBusy(true);
    try {
      await createNewProject(newProjName.trim());
      setNewProjName("");
      setNewProjOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateEpisode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEpName.trim() || busy) return;
    setBusy(true);
    try {
      const created = await createEpisode(newEpName.trim(), copyAssets);
      if (created) {
        setNewEpName("");
        setCopyAssets(false);
        setNewEpOpen(false);
        setSidebarOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRename = async (ep: EpisodeMeta) => {
    if (!renameText.trim() || busy) return;
    setBusy(true);
    try {
      await renameEpisode(ep.episodeId, renameText.trim());
      setRenamingEpId(null);
      setRenameText("");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (epId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteEpisode(epId);
      setConfirmDeleteEpId(null);
    } finally {
      setBusy(false);
    }
  };

  const assetCount = manifest?.assets.length ?? 0;

  return (
    <div
      className="fixed inset-0 z-[65] flex bg-black/75 backdrop-blur-sm"
      onClick={() => setSidebarOpen(false)}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-[300px] sm:w-[330px] max-w-[88vw] flex-col border-r border-gold-border/60 bg-surface shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        {/* 頂部標題 */}
        <div className="flex items-center justify-between border-b border-stroke bg-obsidian/70 px-4 py-3 shrink-0">
          <div className="flex items-center gap-2 text-sm font-bold text-ink">
            <Clapperboard className="h-4 w-4 text-gold" />
            <span>{t("專案與集數工作區", "Projects & Episodes")}</span>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="chamfer-sm border border-stroke bg-panel p-1.5 text-zinc-400 hover:border-gold-border hover:text-gold transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主列表 */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
          {/* 區塊標題 ＋ 新增專案按鈕 */}
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <FolderKanban className="h-3.5 w-3.5 text-gold" />
                {t("全部專案", "Projects")} ({projects.length})
              </span>
              <button
                type="button"
                onClick={() => setNewProjOpen((v) => !v)}
                className="chamfer-sm inline-flex items-center gap-1 border border-gold-border bg-gold/15 px-2.5 py-1 text-[11px] font-semibold text-gold hover:bg-gold/25 transition-colors"
              >
                <Plus className="h-3 w-3" />
                {t("新專案", "New")}
              </button>
            </div>

            {newProjOpen && (
              <form
                onSubmit={(e) => void handleCreateProject(e)}
                className="chamfer-card border border-gold-border bg-panel p-2.5 space-y-2"
              >
                <input
                  autoFocus
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder={t("新專案名稱（例如：新暗黑短劇）", "New project name (e.g. Dark Short Film)")}
                  className="w-full border border-stroke bg-obsidian px-2.5 py-2 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewProjOpen(false)}
                    className="chamfer-sm border border-stroke px-2.5 py-1 text-zinc-400 hover:text-zinc-200"
                  >
                    {t("取消", "Cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !newProjName.trim()}
                    className="chamfer-sm bg-gold px-3 py-1 font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                  >
                    {t("建立專案", "Create Project")}
                  </button>
                </div>
              </form>
            )}

            {/* 專案樹狀清單（展開當前專案的集數子集） */}
            <div className="space-y-2">
              {projects.map((proj) => {
                const isActiveProj = proj.projectId === currentProjectId;
                return (
                  <div
                    key={proj.projectId}
                    className={`chamfer-card border transition-colors ${
                      isActiveProj
                        ? "border-gold-border bg-gold/5"
                        : "border-stroke bg-panel/70 hover:bg-panel"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (!isActiveProj) {
                          void selectProject(proj.projectId, DEFAULT_EPISODE_ID);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isActiveProj ? (
                          <ChevronDown className="h-3.5 w-3.5 text-gold shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                        )}
                        <span
                          className={`truncate font-bold ${
                            isActiveProj ? "text-ink" : "text-zinc-300"
                          }`}
                        >
                          {formatDefaultEpisodeName(proj.name, isEn)}
                        </span>
                      </div>
                      <span className="shrink-0 border border-stroke bg-obsidian px-2 py-0.5 font-mono-tech text-[10px] text-zinc-400">
                        {proj.episodeCount ?? 1} {t("集", (proj.episodeCount ?? 1) === 1 ? "ep" : "eps")}
                      </span>
                    </button>

                    {/* 當前專案的子集（Episodes）區塊 */}
                    {isActiveProj && (
                      <div className="border-t border-stroke px-2.5 py-2.5 space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-gold">
                            <Film className="h-3 w-3" />
                            {t("集數／獨立子畫布", "Episodes / Canvases")} ({episodes.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => setNewEpOpen((v) => !v)}
                            className="chamfer-sm inline-flex items-center gap-1 border border-gold-border/80 bg-gold/15 px-2 py-0.5 text-[10px] font-semibold text-gold hover:bg-gold/25"
                          >
                            <Plus className="h-3 w-3" />
                            {t("新增集數", "New Ep")}
                          </button>
                        </div>

                        {newEpOpen && (
                          <form
                            onSubmit={(e) => void handleCreateEpisode(e)}
                            className="chamfer-sm border border-gold-border bg-obsidian p-2 space-y-2"
                          >
                            <input
                              autoFocus
                              value={newEpName}
                              onChange={(e) => setNewEpName(e.target.value)}
                              placeholder={t("輸入集數名稱（例：EP01 雨夜老巷）", "Episode name (e.g. EP01 Rainy Alley)")}
                              className="w-full border border-stroke bg-panel px-2.5 py-1.5 text-base sm:text-xs text-ink focus:border-gold focus:outline-none"
                            />
                            <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={copyAssets}
                                onChange={(e) => setCopyAssets(e.target.checked)}
                                className="accent-gold"
                              />
                              {t(
                                `順便把 ${assetCount} 筆專案資產卡鋪到新畫布`,
                                `Place ${assetCount} project asset cards on this canvas`
                              )}
                            </label>
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setNewEpOpen(false)}
                                className="px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                              >
                                {t("取消", "Cancel")}
                              </button>
                              <button
                                type="submit"
                                disabled={busy || !newEpName.trim()}
                                className="chamfer-sm bg-gold px-2.5 py-1 text-[11px] font-bold text-obsidian hover:bg-gold-light disabled:opacity-40"
                              >
                                {t("建立子集", "Create Episode")}
                              </button>
                            </div>
                          </form>
                        )}

                        <div className="space-y-1">
                          {episodes.map((ep) => {
                            const isEpActive = ep.episodeId === currentEpisodeId;
                            const isDefault = ep.episodeId === DEFAULT_EPISODE_ID;
                            const isRenaming = renamingEpId === ep.episodeId;
                            const isDeleting = confirmDeleteEpId === ep.episodeId;
                            const epName = formatDefaultEpisodeName(ep.name, isEn);

                            return (
                              <div
                                key={ep.episodeId}
                                className={`chamfer-sm group border px-2 py-1.5 transition-colors ${
                                  isEpActive
                                    ? "border-gold bg-gold/15 text-gold-light"
                                    : "border-transparent hover:border-stroke hover:bg-obsidian/80 text-zinc-300"
                                }`}
                              >
                                {isRenaming ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      autoFocus
                                      value={renameText}
                                      onChange={(e) => setRenameText(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") void handleConfirmRename(ep);
                                        if (e.key === "Escape") setRenamingEpId(null);
                                      }}
                                      className="flex-1 min-w-0 border border-gold bg-obsidian px-2 py-1 text-base sm:text-xs text-ink"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleConfirmRename(ep)}
                                      className="chamfer-sm bg-gold p-1.5 text-obsidian"
                                    >
                                      <Check className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setRenamingEpId(null)}
                                      className="chamfer-sm border border-stroke p-1.5 text-zinc-400"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  </div>
                                ) : isDeleting ? (
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-signal-bright">
                                    <span className="truncate font-semibold">
                                      {t(`刪除「${epName}」畫布？`, `Delete "${epName}" canvas?`)}
                                    </span>
                                    <div className="flex gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteEpId(null)}
                                        className="chamfer-sm border border-stroke px-2 py-0.5 text-zinc-300"
                                      >
                                        {t("否", "No")}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleConfirmDelete(ep.episodeId)}
                                        className="chamfer-sm bg-signal px-2 py-0.5 font-bold text-white"
                                      >
                                        {t("刪除", "Delete")}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-between gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void selectEpisode(ep.episodeId);
                                        setSidebarOpen(false);
                                      }}
                                      className="flex flex-1 items-center gap-2 min-w-0 text-left py-0.5"
                                    >
                                      <span
                                        className={`h-2 w-2 rounded-full shrink-0 ${
                                          isEpActive ? "bg-gold" : "bg-zinc-600"
                                        }`}
                                      />
                                      <span className="truncate font-medium">{epName}</span>
                                    </button>

                                    <div className="flex items-center gap-1 shrink-0">
                                      <span className="font-mono-tech text-[10px] text-zinc-400">
                                        {ep.nodeCount ?? 0} {t("節點", (ep.nodeCount ?? 0) === 1 ? "node" : "nodes")}
                                      </span>
                                      <button
                                        type="button"
                                        title={t("重新命名此集數", "Rename episode")}
                                        onClick={() => {
                                          setRenamingEpId(ep.episodeId);
                                          setRenameText(ep.name);
                                          setConfirmDeleteEpId(null);
                                        }}
                                        className="p-1 text-zinc-500 hover:bg-panel-high hover:text-gold transition-colors"
                                      >
                                        <Edit2 className="h-3 w-3" />
                                      </button>
                                      {!isDefault && (
                                        <button
                                          type="button"
                                          title={t("刪除此子集畫布", "Delete episode canvas")}
                                          onClick={() => {
                                            setConfirmDeleteEpId(ep.episodeId);
                                            setRenamingEpId(null);
                                          }}
                                          className="p-1 text-zinc-500 hover:bg-signal/20 hover:text-signal-bright transition-colors"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 底部說明卡 ＋ 導演風格與鏡頭基準 ＋ Telegram 零 LLM 深層推播開關 */}
        <div className="border-t border-stroke bg-obsidian/80 px-4 py-3 text-[11px] text-zinc-400 space-y-2.5 shrink-0">
          {currentProjectId && (
            <button
              type="button"
              onClick={() => {
                setStyleModalOpen(true);
                setSidebarOpen(false);
              }}
              className="chamfer-card flex w-full items-center justify-between gap-2 border border-gold-border/80 bg-panel p-2.5 text-left hover:bg-gold/10 transition-colors"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="inline-flex items-center gap-1.5 font-bold text-gold">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>{t("導演風格與鏡頭基準", "Director Style & Cameras")}</span>
                </div>
                <div className="truncate text-[11px] text-ink">
                  {pickUiText(isEn, activeStyle?.activeFilmLook?.name, activeStyle?.activeFilmLook?.enName) ||
                    t("尚未鎖定影調（34 套實拍/動漫 × 32 種運鏡）", "34 Film/Anime Looks × 32 Live Motions")}
                </div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className="inline-flex items-center gap-1 border border-gold-border/70 bg-obsidian px-1.5 py-0.5 font-mono-tech text-[10px] text-gold">
                  <Camera className="h-2.5 w-2.5" />
                  {activeStyle?.activeCameraStyles.length ?? 0}/5
                </span>
                <span className="text-[10px] text-zinc-400">{t("預覽庫 →", "Library →")}</span>
              </div>
            </button>
          )}

          {currentProjectId && (
            <button
              type="button"
              onClick={() => {
                setProductionModalOpen(true, "composite");
                setSidebarOpen(false);
              }}
              className="chamfer-card flex w-full items-center justify-between gap-2 border border-gold-border/80 bg-panel p-2.5 text-left hover:bg-gold/10 transition-colors"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="inline-flex items-center gap-1.5 font-bold text-gold">
                  <Wand2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{t("製片工坊｜合圖 ＆ 串片匯出", "Production Studio | Composite & Export")}</span>
                </div>
                <div className="truncate text-[11px] text-ink">
                  {t("角色道具多圖合圖 · 免費單集串片 MP4", "Character/Prop Composite · Free Episode MP4")}
                </div>
              </div>
              <span className="shrink-0 font-mono-tech text-[10px] text-gold">{t("開啟 →", "Open →")}</span>
            </button>
          )}

          {currentProjectId && projectMeta && (
            <div className="chamfer-card border border-stroke bg-panel p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  <Bell className="h-3.5 w-3.5 text-gold" />
                  {t("Telegram / Webhook 深層通知", "Mobile Push Notifications")}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const next = !projectMeta.settings.telegramNotifyEnabled;
                    setBusy(true);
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
                      setBusy(false);
                    }
                  }}
                  className={`chamfer-sm px-2.5 py-0.5 font-mono-tech text-[10px] font-bold transition-colors border ${
                    projectMeta.settings.telegramNotifyEnabled
                      ? "border-gold-border bg-gold/20 text-gold"
                      : "border-stroke bg-obsidian text-zinc-400"
                  }`}
                >
                  {projectMeta.settings.telegramNotifyEnabled ? "● ON" : "○ OFF"}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
                <span>{t("僅推送審核／成片／演變完成", "Approvals / Renders / Storyboards")}</span>
                <button
                  type="button"
                  disabled={testingTg}
                  onClick={async () => {
                    setTestingTg(true);
                    try {
                      const res = await api.testTelegramNotify(currentProjectId);
                      if (res.sent) {
                        pushToast("success", t("已發送測試深層連結通知！", "Test push notification sent!"));
                      } else {
                        pushToast("warn", res.skippedReason || t("測試推播未送出", "Test push skipped"));
                      }
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : String(err));
                    } finally {
                      setTestingTg(false);
                    }
                  }}
                  className="chamfer-sm inline-flex items-center gap-1 border border-gold-border/80 bg-gold/10 px-2 py-0.5 text-gold hover:bg-gold/20 disabled:opacity-40 transition-colors"
                >
                  <Send className="h-2.5 w-2.5" />
                  {testingTg ? t("發送中...", "Sending...") : t("測試推播", "Test Push")}
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-ink">
              <Layers className="h-3.5 w-3.5 text-gold" />
              {t(`本專案跨集共用 ${assetCount} 筆資產`, `${assetCount} Shared Project Assets`)}
            </div>
            <p className="leading-relaxed">
              {t(
                "同一專案內不同集數（子集）各自擁有獨立畫布，但共用同一套角色／場景／音色 ",
                "Episodes in the same project each have their own canvas while sharing one "
              )}
              <code className="font-mono-tech text-gold">@material</code>
              {t(
                " 資產庫，免重複上傳。",
                " library for characters, scenes, props, and voices."
              )}
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
