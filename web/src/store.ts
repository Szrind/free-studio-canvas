import { create } from "zustand";
import {
  DEFAULT_EPISODE_ID,
  type ActiveStyleProfile,
  type CanvasEdge,
  type CanvasNode,
  type EpisodeMeta,
  type FilmLookPreset,
  type JobRecord,
  type Manifest,
  type Preset,
  type ProjectMeta,
  type ResolvedProjectStyleContext,
  type StyleLibraryFile,
  type VideoAnalysis,
} from "@studio/shared";
import {
  applyUiLangToDom,
  loadInitialUiLang,
  type UiLang,
} from "./utils/uiLang";
import {
  api,
  ApiError,
  type HealthInfo,
  type ProjectSummary,
  type RenoiseStatusInfo,
  type VeniceStatusInfo,
  type WorkflowTemplateInfo,
} from "./api";

interface ToastMessage {
  id: string;
  tone: "info" | "success" | "warn" | "error";
  text: string;
}

export type UiThemeMode = "dark" | "light";

const UI_THEME_STORAGE_KEY = "studio_canvas_ui_theme";

function loadInitialUiTheme(): UiThemeMode {
  try {
    const saved = localStorage.getItem(UI_THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  return "dark";
}

function applyUiThemeToDom(theme: UiThemeMode): void {
  try {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle("dark", theme === "dark");
    root.classList.toggle("light", theme === "light");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#F3F3F1" : "#0A0A0C");
    }
    localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore
  }
}

function syncUrlProjectEpisode(projectId: string, episodeId: string) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("project", projectId);
    if (episodeId && episodeId !== DEFAULT_EPISODE_ID) {
      url.searchParams.set("episode", episodeId);
    } else {
      url.searchParams.delete("episode");
    }
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  } catch {
    // ignore
  }
}

interface StudioStore {
  health: HealthInfo | null;
  veniceStatus: VeniceStatusInfo | null;
  renoiseStatus: RenoiseStatusInfo | null;
  presets: Preset[];
  templates: WorkflowTemplateInfo[];
  styleLibrary: StyleLibraryFile | null;
  activeStyle: ResolvedProjectStyleContext | null;
  projects: ProjectSummary[];
  currentProjectId: string | null;
  projectMeta: ProjectMeta | null;
  episodes: EpisodeMeta[];
  currentEpisodeId: string;
  revision: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  pendingApprovals: JobRecord[];
  activeJobs: JobRecord[];
  recentJobs: JobRecord[];
  analyses: VideoAnalysis[];
  manifest: Manifest | null;
  selectedNodeId: string | null;
  sseConnected: boolean;
  lastSyncNotice: string | null;
  sidebarOpen: boolean;
  drawerOpen: boolean;
  approvalModalOpen: boolean;
  templateModalOpen: boolean;
  styleModalOpen: boolean;
  productionModalOpen: boolean;
  productionModalTab: "composite" | "assembly";
  platformsModalOpen: boolean;
  platformsModalTab: "venice" | "renoise";
  showCameraCardsOnCanvas: boolean;
  cameraDeckOpen: boolean;
  cameraDeckPromptId: string | null;
  cameraDeckPendingOnly: boolean;
  loading: boolean;
  toasts: ToastMessage[];
  uiTheme: UiThemeMode;
  uiLang: UiLang;

  setUiTheme: (theme: UiThemeMode) => void;
  toggleUiTheme: () => void;
  setUiLang: (lang: UiLang) => void;
  toggleUiLang: () => void;
  pushToast: (tone: ToastMessage["tone"], text: string) => void;
  dismissToast: (id: string) => void;
  setSelectedNodeId: (id: string | null) => void;
  setSidebarOpen: (open: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  setApprovalModalOpen: (open: boolean) => void;
  setTemplateModalOpen: (open: boolean) => void;
  setStyleModalOpen: (open: boolean) => void;
  setProductionModalOpen: (open: boolean, tab?: "composite" | "assembly") => void;
  setPlatformsModalOpen: (open: boolean, tab?: "venice" | "renoise") => void;
  setPlatformsModalTab: (tab: "venice" | "renoise") => void;
  setShowCameraCardsOnCanvas: (show: boolean) => void;
  toggleShowCameraCardsOnCanvas: () => void;
  openCameraDeck: (options?: { promptId?: string | null; pendingOnly?: boolean }) => void;
  closeCameraDeck: () => void;
  setCameraDeckFilter: (options: { promptId?: string | null; pendingOnly?: boolean }) => void;
  setSseConnected: (connected: boolean) => void;

  bootstrap: () => Promise<void>;
  refreshVeniceStatus: (probe?: boolean) => Promise<void>;
  refreshRenoiseStatus: (probe?: boolean) => Promise<void>;
  refreshProjectsList: () => Promise<void>;
  selectProject: (projectId: string, preferEpisodeId?: string) => Promise<void>;
  selectEpisode: (episodeId: string) => Promise<void>;
  refreshProject: (projectId?: string, silent?: boolean, episodeId?: string) => Promise<void>;
  createNewProject: (name: string) => Promise<void>;
  createEpisode: (name: string, copyAssetNodes?: boolean) => Promise<EpisodeMeta | null>;
  renameEpisode: (episodeId: string, name: string) => Promise<void>;
  deleteEpisode: (episodeId: string) => Promise<void>;
  updateProjectStyle: (patch: Partial<ActiveStyleProfile>) => Promise<void>;
  saveCustomFilmLook: (
    look: Partial<FilmLookPreset> & { name: string }
  ) => Promise<FilmLookPreset | null>;
  deleteCustomFilmLook: (lookId: string) => Promise<void>;
  addActiveStyleToCanvas: () => Promise<void>;

  patchCanvasSafe: (patch: {
    upsertNodes?: CanvasNode[];
    deleteNodeIds?: string[];
    upsertEdges?: CanvasEdge[];
    deleteEdgeIds?: string[];
  }) => Promise<boolean>;

  updateLocalNodes: (nodes: CanvasNode[]) => void;
}

export const useStudioStore = create<StudioStore>((set, get) => ({
  health: null,
  veniceStatus: null,
  renoiseStatus: null,
  presets: [],
  templates: [],
  styleLibrary: null,
  activeStyle: null,
  projects: [],
  currentProjectId: null,
  projectMeta: null,
  episodes: [],
  currentEpisodeId: DEFAULT_EPISODE_ID,
  revision: 1,
  nodes: [],
  edges: [],
  pendingApprovals: [],
  activeJobs: [],
  recentJobs: [],
  analyses: [],
  manifest: null,
  selectedNodeId: null,
  sseConnected: false,
  lastSyncNotice: null,
  sidebarOpen: false,
  drawerOpen: false,
  approvalModalOpen: false,
  templateModalOpen: false,
  styleModalOpen: false,
  productionModalOpen: false,
  productionModalTab: "composite",
  platformsModalOpen: false,
  platformsModalTab: "venice",
  showCameraCardsOnCanvas: false,
  cameraDeckOpen: false,
  cameraDeckPromptId: null,
  cameraDeckPendingOnly: false,
  loading: false,
  toasts: [],
  uiTheme: (() => {
    const initial = loadInitialUiTheme();
    applyUiThemeToDom(initial);
    return initial;
  })(),

  uiLang: (() => {
    const initial = loadInitialUiLang();
    applyUiLangToDom(initial);
    return initial;
  })(),

  setUiTheme: (theme) => {
    applyUiThemeToDom(theme);
    set({ uiTheme: theme });
  },

  toggleUiTheme: () => {
    const next: UiThemeMode = get().uiTheme === "dark" ? "light" : "dark";
    applyUiThemeToDom(next);
    set({ uiTheme: next });
  },

  setUiLang: (lang) => {
    applyUiLangToDom(lang);
    set({ uiLang: lang });
  },

  toggleUiLang: () => {
    const next: UiLang = get().uiLang === "en" ? "zh-TW" : "en";
    applyUiLangToDom(next);
    set({ uiLang: next });
  },

  pushToast: (tone, text) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone, text }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4500);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setSelectedNodeId: (id) => set({ selectedNodeId: id }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setDrawerOpen: (open) => set({ drawerOpen: open }),
  setApprovalModalOpen: (open) => set({ approvalModalOpen: open }),
  setTemplateModalOpen: (open) => set({ templateModalOpen: open }),
  setStyleModalOpen: (open) => set({ styleModalOpen: open }),
  setProductionModalOpen: (open, tab) =>
    set((s) => ({
      productionModalOpen: open,
      productionModalTab: tab ?? s.productionModalTab,
    })),
  setPlatformsModalOpen: (open, tab) =>
    set((s) => ({
      platformsModalOpen: open,
      platformsModalTab: tab ?? s.platformsModalTab,
    })),
  setPlatformsModalTab: (tab) => set({ platformsModalTab: tab }),
  setShowCameraCardsOnCanvas: (show) =>
    set((s) => {
      let nextSelected = s.selectedNodeId;
      if (!show && !s.cameraDeckOpen && s.selectedNodeId) {
        const cur = s.nodes.find((n) => n.id === s.selectedNodeId);
        if (cur?.type === "camera_motion") {
          nextSelected = null;
        }
      }
      return { showCameraCardsOnCanvas: show, selectedNodeId: nextSelected };
    }),
  toggleShowCameraCardsOnCanvas: () => {
    const next = !get().showCameraCardsOnCanvas;
    get().setShowCameraCardsOnCanvas(next);
  },
  openCameraDeck: (options) =>
    set((s) => ({
      cameraDeckOpen: true,
      cameraDeckPromptId:
        options && "promptId" in options ? options.promptId ?? null : s.cameraDeckPromptId,
      cameraDeckPendingOnly:
        options && "pendingOnly" in options
          ? Boolean(options.pendingOnly)
          : s.cameraDeckPendingOnly,
    })),
  closeCameraDeck: () => set({ cameraDeckOpen: false }),
  setCameraDeckFilter: (options) =>
    set((s) => ({
      cameraDeckPromptId:
        "promptId" in options ? options.promptId ?? null : s.cameraDeckPromptId,
      cameraDeckPendingOnly:
        "pendingOnly" in options
          ? Boolean(options.pendingOnly)
          : s.cameraDeckPendingOnly,
    })),
  setSseConnected: (connected) => set({ sseConnected: connected }),

  updateLocalNodes: (nodes) => set({ nodes }),

  refreshVeniceStatus: async (probe = false) => {
    try {
      const st = await api.getVeniceStatus(probe);
      set({ veniceStatus: st });
    } catch {
      // 忽略探測異常
    }
  },

  refreshRenoiseStatus: async (probe = false) => {
    try {
      const st = await api.getRenoiseStatus(probe);
      set({ renoiseStatus: st });
    } catch {
      // 忽略探測異常
    }
  },

  refreshProjectsList: async () => {
    try {
      const res = await api.listProjects();
      set({ projects: res.projects });
    } catch {
      // ignore
    }
  },

  bootstrap: async () => {
    set({ loading: true });
    try {
      const [health, veniceStatus, renoiseStatus, presetsRes, templatesRes, styleLibrary, projectsRes] = await Promise.all([
        api.getHealth(),
        api.getVeniceStatus(false).catch(() => null),
        api.getRenoiseStatus(false).catch(() => null),
        api.getPresets(),
        api.getTemplates().catch(() => ({ templates: [] })),
        api.getStyles().catch(() => null),
        api.listProjects(),
      ]);
      set({
        health,
        veniceStatus,
        renoiseStatus,
        presets: presetsRes.presets,
        templates: templatesRes.templates,
        styleLibrary,
        projects: projectsRes.projects,
      });

      // 非阻塞背景探測雙平台實時餘額（零扣費唯讀端點，讓頂部按鈕自動顯示餘額）
      if (veniceStatus?.configured) {
        void get().refreshVeniceStatus(true);
      }
      if (renoiseStatus?.connected) {
        void get().refreshRenoiseStatus(true);
      }

      const params = new URLSearchParams(window.location.search);
      const urlProject = params.get("project");
      const urlEpisode = params.get("episode") || undefined;
      const urlApprove = params.get("approveJob");
      const renoiseAuthResult = params.get("renoiseAuth");
      const renoiseAuthMsg = params.get("msg");

      if (renoiseAuthResult) {
        const en = get().uiLang === "en";
        if (renoiseAuthResult === "ok") {
          get().pushToast(
            "success",
            en
              ? "Connected to Renoise! Verifying account and credit balance..."
              : "已成功連結 Renoise 官方帳號！正在驗證帳號與積分狀態..."
          );
          set({ platformsModalOpen: true, platformsModalTab: "renoise" });
          void get().refreshRenoiseStatus(true);
        } else {
          get().pushToast(
            "error",
            en
              ? `Renoise authorization incomplete: ${renoiseAuthMsg || 'Open "Balances" to authorize Renoise again'}`
              : `Renoise 授權未完成：${renoiseAuthMsg || "請重新點選「平台餘額」進行 Renoise 授權"}`
          );
          set({ platformsModalOpen: true, platformsModalTab: "renoise" });
        }
        window.history.replaceState({}, "", window.location.pathname);
      }

      let targetId =
        urlProject && projectsRes.projects.some((p) => p.projectId === urlProject)
          ? urlProject
          : projectsRes.projects[0]?.projectId;

      if (!targetId) {
        const created = await api.createProject(
          get().uiLang === "en" ? "Default Film Project" : "預設影音創作專案"
        );
        targetId = created.project.projectId;
        const refreshed = await api.listProjects();
        set({ projects: refreshed.projects });
      }

      await get().selectProject(targetId, urlEpisode);
      if (urlApprove && (typeof window === "undefined" || window.innerWidth >= 1024)) {
        set({ approvalModalOpen: true });
      }
    } catch (err) {
      const en = get().uiLang === "en";
      get().pushToast(
        "error",
        en
          ? `Initialization failed: ${err instanceof Error ? err.message : String(err)}`
          : `初始化連線失敗：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      set({ loading: false });
    }
  },

  selectProject: async (projectId, preferEpisodeId) => {
    const nextEp = preferEpisodeId || DEFAULT_EPISODE_ID;
    set({
      currentProjectId: projectId,
      currentEpisodeId: nextEp,
      selectedNodeId: null,
      cameraDeckOpen: false,
      cameraDeckPromptId: null,
      cameraDeckPendingOnly: false,
    });
    await get().refreshProject(projectId, false, nextEp);
    syncUrlProjectEpisode(projectId, get().currentEpisodeId);
  },

  selectEpisode: async (episodeId) => {
    const projectId = get().currentProjectId;
    if (!projectId) return;
    const ep = episodeId || DEFAULT_EPISODE_ID;
    set({
      currentEpisodeId: ep,
      selectedNodeId: null,
      cameraDeckOpen: false,
      cameraDeckPromptId: null,
      cameraDeckPendingOnly: false,
    });
    await get().refreshProject(projectId, false, ep);
    syncUrlProjectEpisode(projectId, ep);
  },

  refreshProject: async (projectIdArg, silent = true, episodeIdArg) => {
    const projectId = projectIdArg || get().currentProjectId;
    if (!projectId) return;
    const targetEpisodeId = episodeIdArg || get().currentEpisodeId || DEFAULT_EPISODE_ID;
    if (!silent) set({ loading: true });
    try {
      // 先嘗試抓指定集數；若該集數已不存在則安全回退 default
      let resolvedEp = targetEpisodeId;
      let state;
      let canvas;
      try {
        [state, canvas] = await Promise.all([
          api.getProjectState(projectId, resolvedEp),
          api.getCanvas(projectId, resolvedEp),
        ]);
      } catch (err) {
        if (resolvedEp !== DEFAULT_EPISODE_ID) {
          resolvedEp = DEFAULT_EPISODE_ID;
          [state, canvas] = await Promise.all([
            api.getProjectState(projectId, resolvedEp),
            api.getCanvas(projectId, resolvedEp),
          ]);
        } else {
          throw err;
        }
      }

      const en = get().uiLang === "en";
      set({
        projectMeta: state.project,
        episodes: state.episodes ?? [],
        currentEpisodeId: resolvedEp,
        revision: canvas.revision,
        nodes: canvas.nodes,
        edges: canvas.edges,
        pendingApprovals: state.pendingApprovals,
        activeJobs: state.activeJobs,
        recentJobs: state.recentJobs,
        analyses: state.analyses,
        manifest: state.manifest,
        activeStyle: state.activeStyle ?? null,
        lastSyncNotice: en
          ? `Synced v${canvas.revision} (${canvas.updatedBy})`
          : `已同步 v${canvas.revision}（${canvas.updatedBy}）`,
      });
    } catch (err) {
      const en = get().uiLang === "en";
      get().pushToast(
        "error",
        en
          ? `Failed to refresh project: ${err instanceof Error ? err.message : String(err)}`
          : `刷新專案失敗：${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      if (!silent) set({ loading: false });
    }
  },

  createNewProject: async (name) => {
    try {
      const created = await api.createProject(name);
      const list = await api.listProjects();
      set({ projects: list.projects });
      await get().selectProject(created.project.projectId, DEFAULT_EPISODE_ID);
      const en = get().uiLang === "en";
      get().pushToast(
        "success",
        en
          ? `Created project "${name}" (4-tier folders ready)`
          : `已建立專案「${name}」（四層目錄就緒）`
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  createEpisode: async (name, copyAssetNodes = false) => {
    const projectId = get().currentProjectId;
    if (!projectId) return null;
    try {
      const res = await api.createEpisode(projectId, name, copyAssetNodes);
      set({ episodes: res.episodes });
      await get().refreshProjectsList();
      await get().selectEpisode(res.episode.episodeId);
      const en = get().uiLang === "en";
      get().pushToast(
        "success",
        en
          ? `Created episode "${res.episode.name}" and switched to its canvas!`
          : `已建立集數子集「${res.episode.name}」並切換至獨立畫布！`
      );
      return res.episode;
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
      return null;
    }
  },

  renameEpisode: async (episodeId, name) => {
    const projectId = get().currentProjectId;
    if (!projectId) return;
    try {
      const res = await api.renameEpisode(projectId, episodeId, name);
      set({ episodes: res.episodes });
      const en = get().uiLang === "en";
      get().pushToast(
        "success",
        en
          ? `Renamed episode to "${res.episode.name}"`
          : `已將集數重新命名為「${res.episode.name}」`
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  deleteEpisode: async (episodeId) => {
    const projectId = get().currentProjectId;
    if (!projectId) return;
    try {
      const res = await api.deleteEpisode(projectId, episodeId);
      set({ episodes: res.episodes });
      await get().refreshProjectsList();
      if (get().currentEpisodeId === episodeId) {
        await get().selectEpisode(DEFAULT_EPISODE_ID);
      }
      const en = get().uiLang === "en";
      get().pushToast(
        "info",
        en
          ? "Episode canvas deleted (shared project assets preserved)"
          : "已刪除該集數子畫布（專案共享資產保持不變）"
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  updateProjectStyle: async (patch) => {
    const projectId = get().currentProjectId;
    if (!projectId) return;
    try {
      const activeStyle = await api.updateProjectStyle(projectId, patch);
      set({ activeStyle });
      const en = get().uiLang === "en";
      const lookName = en
        ? activeStyle.activeFilmLook?.enName ||
          activeStyle.activeFilmLook?.name ||
          "No look locked"
        : activeStyle.activeFilmLook?.name || "未鎖定影調";
      const camCount = activeStyle.activeCameraStyles.length;
      get().pushToast(
        "success",
        en
          ? `Locked style: ${lookName}${camCount > 0 ? ` + ${camCount} camera move(s)` : ""} (auto-applied to next AI step)`
          : `已鎖定導演風格：${lookName}${camCount > 0 ? ` ＋ ${camCount} 種運鏡` : ""}（AI 編導引擎下一步將自動參照）`
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  saveCustomFilmLook: async (look) => {
    const projectId = get().currentProjectId;
    if (!projectId) return null;
    try {
      const res = await api.saveCustomFilmLook(projectId, look);
      set({ activeStyle: res.context });
      const en = get().uiLang === "en";
      get().pushToast(
        "success",
        en
          ? `Saved & locked custom look "${res.look.enName || res.look.name}"`
          : `已儲存並鎖定自訂電影風格「${res.look.name}」`
      );
      return res.look;
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
      return null;
    }
  },

  deleteCustomFilmLook: async (lookId) => {
    const projectId = get().currentProjectId;
    if (!projectId) return;
    try {
      const activeStyle = await api.deleteCustomFilmLook(projectId, lookId);
      set({ activeStyle });
      const en = get().uiLang === "en";
      get().pushToast(
        "info",
        en ? "Deleted custom film look" : "已刪除自訂電影風格"
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  addActiveStyleToCanvas: async () => {
    const { currentProjectId, currentEpisodeId, revision } = get();
    if (!currentProjectId) return;
    try {
      const res = await api.addStyleToCanvas(currentProjectId, revision, currentEpisodeId);
      set({
        revision: res.canvas.revision,
        nodes: res.canvas.nodes,
        edges: res.canvas.edges,
      });
      const en = get().uiLang === "en";
      get().pushToast(
        "success",
        en
          ? "Added locked film look & camera baseline cards to this episode canvas!"
          : "已將目前鎖定的電影風格與鏡頭基準鋪上本集畫布！"
      );
    } catch (err) {
      get().pushToast("error", err instanceof Error ? err.message : String(err));
    }
  },

  patchCanvasSafe: async (patch) => {
    const { currentProjectId, currentEpisodeId, revision, pushToast, refreshProject } = get();
    if (!currentProjectId) return false;
    try {
      const res = await api.patchCanvas(currentProjectId, {
        expectedRevision: revision,
        episodeId: currentEpisodeId,
        ...patch,
      });
      set({
        revision: res.canvas.revision,
        nodes: res.canvas.nodes,
        edges: res.canvas.edges,
      });
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "REVISION_CONFLICT") {
        const en = get().uiLang === "en";
        pushToast(
          "warn",
          en
            ? "External agent updated the canvas (revision conflict) — reloaded latest version!"
            : "偵測到外部 Agent 已更新畫布（樂觀鎖衝突），已為您重新載入最新版本！"
        );
        await refreshProject(currentProjectId, true, currentEpisodeId);
        return false;
      }
      pushToast("error", err instanceof Error ? err.message : String(err));
      return false;
    }
  },
}));
