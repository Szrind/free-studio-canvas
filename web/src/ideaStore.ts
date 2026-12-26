import { create } from "zustand";
import type {
  AgentEngineId,
  AgentRunRecord,
  AgentStatusInfo,
  CanvasSyncClipStatus,
  IdeaStage,
  IdeaSummary,
  NodeOriginMeta,
  TakeRecord,
} from "@studio/shared";
import { api, type IdeaBundleResponse, type ScriptFileEntry } from "./api";
import { useStudioStore } from "./store";
import { sanitizeSafeMediaUrl } from "./utils/safeMediaUrl";

export type DisplayModePref = "auto" | "mobile" | "desktop";
export type MobileTabId = "ideas" | "approvals" | "replication" | "canvas" | "review";

export interface ReviewTakeTarget {
  projectId: string;
  episodeId: string;
  episodeName?: string;
  nodeId: string;
  nodeLabel?: string;
  originMeta?: NodeOriginMeta;
  take: TakeRecord;
}

export interface LightboxImageTarget {
  url: string;
  projectId?: string;
  title?: string;
  subtitle?: string;
}

export interface OfflineIdeaDraft {
  id: string;
  createdAt: string;
  text: string;
}

const LOCAL_DRAFTS_KEY = "studio_idea_local_drafts_v1";
const DISPLAY_MODE_KEY = "studio_display_mode_v1";
export const OFFLINE_DRAFTS_KEY = "studio_offline_idea_drafts_v1";

interface LocalDraftCache {
  inputDrafts: Record<string, string>; // `${ideaId}:${stage}` -> text
  shotComments: Record<string, string>; // `${ideaId}:${shotId}` -> comment
  globalComments: Record<string, string>; // `${ideaId}` -> global comment
}

function loadLocalDraftCache(): LocalDraftCache {
  try {
    const raw = localStorage.getItem(LOCAL_DRAFTS_KEY);
    if (!raw) return { inputDrafts: {}, shotComments: {}, globalComments: {} };
    const parsed = JSON.parse(raw) as Partial<LocalDraftCache>;
    return {
      inputDrafts: parsed.inputDrafts ?? {},
      shotComments: parsed.shotComments ?? {},
      globalComments: parsed.globalComments ?? {},
    };
  } catch {
    return { inputDrafts: {}, shotComments: {}, globalComments: {} };
  }
}

function saveLocalDraftCache(cache: LocalDraftCache) {
  try {
    localStorage.setItem(LOCAL_DRAFTS_KEY, JSON.stringify(cache));
  } catch {
    // 忽略配額限制
  }
}

function loadDisplayMode(): DisplayModePref {
  try {
    const val = localStorage.getItem(DISPLAY_MODE_KEY);
    if (val === "mobile" || val === "desktop" || val === "auto") return val;
  } catch {
    // ignore
  }
  return "auto";
}

function loadOfflineDrafts(): OfflineIdeaDraft[] {
  try {
    const raw = localStorage.getItem(OFFLINE_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineIdeaDraft[]) : [];
  } catch {
    return [];
  }
}

const initialDrafts = loadLocalDraftCache();

interface IdeaStore {
  // === 顯示殼與視窗狀態（手機與摺疊機展開切換 0 蒸發全部下沉至此）===
  displayMode: DisplayModePref;
  activeMobileTab: MobileTabId;
  modalOpen: boolean;
  minimized: boolean;
  activeStage: IdeaStage;
  activeClipFilter: string; // "ALL" | "CL01" | ...
  storyboardViewMode: "list" | "triage" | "split";
  focusedShotId: string | null;
  reviewTarget: ReviewTakeTarget | null;
  lightboxImage: LightboxImageTarget | null;

  // === 雙引擎與專案演變單遠端資料 ===
  agents: AgentStatusInfo[];
  selectedEngine: AgentEngineId;
  selectedModelByEngine: Record<AgentEngineId, string>;
  selectedProfileByEngine: Record<AgentEngineId, string>;
  ideas: IdeaSummary[];
  currentIdeaId: string | null;
  bundle: IdeaBundleResponse | null;
  scriptsFiles: ScriptFileEntry[];
  canvasSyncClips: CanvasSyncClipStatus[];
  loadingIdea: boolean;

  // === 即時串流與心跳（與主畫布 SSE 完全分流）===
  activeRunsByStage: Partial<Record<IdeaStage, AgentRunRecord>>;
  streamTextByRunId: Record<string, string>;
  heartbeatByRunId: Record<string, { elapsedSec: number; bytesReceived: number }>;

  // === 本地未送出草稿與點評（與遠端 SSE 物理隔離，永不被遠端刷新覆蓋）===
  inputDrafts: Record<string, string>;
  shotComments: Record<string, string>;
  globalComments: Record<string, string>;
  offlineDrafts: OfflineIdeaDraft[];

  // === 行動分享選單暫存（Share Target 必停確認卡，絕不自動拉片）===
  pendingSharePayload: { url: string; title: string; rawText: string } | null;

  // === Actions ===
  setDisplayMode: (mode: DisplayModePref) => void;
  setActiveMobileTab: (tab: MobileTabId) => void;
  setModalOpen: (open: boolean) => void;
  setMinimized: (min: boolean) => void;
  setActiveStage: (stage: IdeaStage) => void;
  setActiveClipFilter: (clipId: string) => void;
  setStoryboardViewMode: (mode: "list" | "triage" | "split") => void;
  setFocusedShotId: (shotId: string | null) => void;
  openReviewRoom: (target: ReviewTakeTarget) => void;
  closeReviewRoom: () => void;
  openLightbox: (img: LightboxImageTarget) => void;
  closeLightbox: () => void;
  setSelectedEngine: (engine: AgentEngineId) => void;
  setSelectedModel: (engine: AgentEngineId, model: string) => void;
  setSelectedProfile: (engine: AgentEngineId, profile: string) => void;
  setPendingSharePayload: (
    payload: { url: string; title: string; rawText: string } | null
  ) => void;

  setInputDraft: (ideaId: string, stage: IdeaStage, text: string) => void;
  setShotComment: (ideaId: string, shotId: string, text: string) => void;
  clearIdeaComments: (ideaId: string) => void;
  setGlobalComment: (ideaId: string, text: string) => void;
  flushDraftsToStorage: () => void;
  refreshOfflineDrafts: () => void;
  removeOfflineDraft: (draftId: string) => void;

  refreshAgentsStatus: (force?: boolean) => Promise<void>;
  loadProjectIdeas: (projectId: string, preferIdeaId?: string) => Promise<void>;
  selectIdea: (projectId: string, ideaId: string) => Promise<void>;
  createIdeaAndSelect: (
    projectId: string,
    title: string,
    episodeId?: string
  ) => Promise<string | null>;
  refreshCurrentBundle: (projectId: string) => Promise<void>;
  refreshScriptsFiles: (projectId: string) => Promise<void>;
  refreshCanvasSyncStatus: (
    projectId: string,
    ideaId?: string,
    episodeId?: string
  ) => Promise<void>;
  trackRun: (run: AgentRunRecord) => void;
  handleIdeaSseEvent: (
    projectId: string,
    eventType: string,
    payload: Record<string, unknown>
  ) => void;
}

export const useIdeaStore = create<IdeaStore>((set, get) => ({
  displayMode: loadDisplayMode(),
  activeMobileTab: "ideas",
  modalOpen: false,
  minimized: false,
  activeStage: "prose",
  activeClipFilter: "ALL",
  storyboardViewMode: "list",
  focusedShotId: null,
  reviewTarget: null,
  lightboxImage: null,

  agents: [],
  selectedEngine: "openai_compatible",
  selectedModelByEngine: {
    openai_compatible: "default",
    hermes: "default",
    agy: "default",
  },
  selectedProfileByEngine: {
    openai_compatible: "default",
    hermes: "default",
    agy: "default",
  },
  ideas: [],
  currentIdeaId: null,
  bundle: null,
  scriptsFiles: [],
  canvasSyncClips: [],
  loadingIdea: false,

  activeRunsByStage: {},
  streamTextByRunId: {},
  heartbeatByRunId: {},

  inputDrafts: initialDrafts.inputDrafts,
  shotComments: initialDrafts.shotComments,
  globalComments: initialDrafts.globalComments,
  offlineDrafts: loadOfflineDrafts(),
  pendingSharePayload: null,

  setDisplayMode: (mode) => {
    try {
      localStorage.setItem(DISPLAY_MODE_KEY, mode);
    } catch {
      // ignore
    }
    set({ displayMode: mode });
  },
  setActiveMobileTab: (tab) => set({ activeMobileTab: tab }),
  setModalOpen: (open) => set({ modalOpen: open, minimized: open ? false : get().minimized }),
  setMinimized: (min) => set({ minimized: min, modalOpen: min ? false : true }),
  setActiveStage: (stage) => set({ activeStage: stage }),
  setActiveClipFilter: (clipId) => set({ activeClipFilter: clipId }),
  setStoryboardViewMode: (mode) => set({ storyboardViewMode: mode }),
  setFocusedShotId: (shotId) => set({ focusedShotId: shotId }),
  openReviewRoom: (target) => set({ reviewTarget: target }),
  closeReviewRoom: () => set({ reviewTarget: null }),
  openLightbox: (img) => {
    const pid = img.projectId ?? useStudioStore.getState().currentProjectId;
    const safeUrl = sanitizeSafeMediaUrl(img.url, pid);
    if (!safeUrl) return;
    set({ lightboxImage: { ...img, projectId: pid ?? undefined, url: safeUrl } });
  },
  closeLightbox: () => set({ lightboxImage: null }),
  setSelectedEngine: (engine) => set({ selectedEngine: engine }),
  setSelectedModel: (engine, model) =>
    set((s) => ({
      selectedModelByEngine: { ...s.selectedModelByEngine, [engine]: model },
    })),
  setSelectedProfile: (engine, profile) =>
    set((s) => ({
      selectedProfileByEngine: { ...s.selectedProfileByEngine, [engine]: profile },
    })),
  setPendingSharePayload: (payload) => set({ pendingSharePayload: payload }),

  setInputDraft: (ideaId, stage, text) => {
    const key = `${ideaId}:${stage}`;
    set((s) => {
      const next = { ...s.inputDrafts, [key]: text };
      saveLocalDraftCache({
        inputDrafts: next,
        shotComments: s.shotComments,
        globalComments: s.globalComments,
      });
      return { inputDrafts: next };
    });
  },

  setShotComment: (ideaId, shotId, text) => {
    const key = `${ideaId}:${shotId}`;
    set((s) => {
      const next = { ...s.shotComments };
      if (text.trim()) next[key] = text;
      else delete next[key];
      saveLocalDraftCache({
        inputDrafts: s.inputDrafts,
        shotComments: next,
        globalComments: s.globalComments,
      });
      return { shotComments: next };
    });
  },

  clearIdeaComments: (ideaId) => {
    set((s) => {
      const nextShots: Record<string, string> = {};
      for (const [k, v] of Object.entries(s.shotComments)) {
        if (!k.startsWith(`${ideaId}:`)) nextShots[k] = v;
      }
      const nextGlobal = { ...s.globalComments };
      delete nextGlobal[ideaId];
      saveLocalDraftCache({
        inputDrafts: s.inputDrafts,
        shotComments: nextShots,
        globalComments: nextGlobal,
      });
      return { shotComments: nextShots, globalComments: nextGlobal };
    });
  },

  setGlobalComment: (ideaId, text) => {
    set((s) => {
      const next = { ...s.globalComments, [ideaId]: text };
      saveLocalDraftCache({
        inputDrafts: s.inputDrafts,
        shotComments: s.shotComments,
        globalComments: next,
      });
      return { globalComments: next };
    });
  },

  flushDraftsToStorage: () => {
    const s = get();
    saveLocalDraftCache({
      inputDrafts: s.inputDrafts,
      shotComments: s.shotComments,
      globalComments: s.globalComments,
    });
  },

  refreshOfflineDrafts: () => set({ offlineDrafts: loadOfflineDrafts() }),

  removeOfflineDraft: (draftId) => {
    const next = get().offlineDrafts.filter((d) => d.id !== draftId);
    try {
      localStorage.setItem(OFFLINE_DRAFTS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    set({ offlineDrafts: next });
  },

  refreshAgentsStatus: async (force = false) => {
    try {
      const res = await api.getAgentsStatus(force);
      set({ agents: res.agents });
    } catch {
      // ignore
    }
  },

  refreshScriptsFiles: async (projectId) => {
    try {
      const res = await api.listScriptsFiles(projectId);
      set({ scriptsFiles: res.files });
    } catch {
      set({ scriptsFiles: [] });
    }
  },

  refreshCanvasSyncStatus: async (projectId, ideaIdArg, episodeIdArg) => {
    const ideaId = ideaIdArg || get().currentIdeaId;
    if (!ideaId) return;
    try {
      const res = await api.getIdeaCanvasSyncStatus(projectId, ideaId, episodeIdArg);
      set({ canvasSyncClips: res.clips });
    } catch {
      set({ canvasSyncClips: [] });
    }
  },

  loadProjectIdeas: async (projectId, preferIdeaId) => {
    set({ loadingIdea: true });
    try {
      const [listRes] = await Promise.all([
        api.listIdeas(projectId),
        get().refreshAgentsStatus(false),
        get().refreshScriptsFiles(projectId),
      ]);
      const ideas = listRes.ideas;
      set({ ideas });
      const targetId =
        preferIdeaId && ideas.some((i) => i.ideaId === preferIdeaId)
          ? preferIdeaId
          : get().currentIdeaId && ideas.some((i) => i.ideaId === get().currentIdeaId)
          ? get().currentIdeaId
          : ideas[0]?.ideaId || null;

      if (targetId) {
        await get().selectIdea(projectId, targetId);
      } else {
        set({ currentIdeaId: null, bundle: null, activeRunsByStage: {} });
      }
    } finally {
      set({ loadingIdea: false });
    }
  },

  selectIdea: async (projectId, ideaId) => {
    set({ currentIdeaId: ideaId, loadingIdea: true, activeClipFilter: "ALL" });
    try {
      const bundle = await api.getIdeaBundle(projectId, ideaId);
      const running: Partial<Record<IdeaStage, AgentRunRecord>> = {};
      for (const r of bundle.recentRuns) {
        if ((r.status === "RUNNING" || r.status === "QUEUED") && !running[r.stage]) {
          running[r.stage] = r;
        }
      }
      set({ bundle, activeRunsByStage: running });
      if (bundle.stages.prompts) {
        void get().refreshCanvasSyncStatus(projectId, ideaId);
      }
    } finally {
      set({ loadingIdea: false });
    }
  },

  createIdeaAndSelect: async (projectId, title, episodeId) => {
    const res = await api.createIdea(projectId, title, undefined, episodeId);
    await get().loadProjectIdeas(projectId, res.meta.ideaId);
    set({ activeStage: "prose" });
    return res.meta.ideaId;
  },

  refreshCurrentBundle: async (projectId) => {
    const ideaId = get().currentIdeaId;
    if (!ideaId) return;
    try {
      const [listRes, bundle] = await Promise.all([
        api.listIdeas(projectId),
        api.getIdeaBundle(projectId, ideaId),
      ]);
      const running: Partial<Record<IdeaStage, AgentRunRecord>> = {};
      for (const r of bundle.recentRuns) {
        if ((r.status === "RUNNING" || r.status === "QUEUED") && !running[r.stage]) {
          running[r.stage] = r;
        }
      }
      set({ ideas: listRes.ideas, bundle, activeRunsByStage: running });
      if (bundle.stages.prompts) {
        void get().refreshCanvasSyncStatus(projectId, ideaId);
      }
    } catch {
      // ignore
    }
  },

  trackRun: (run) => {
    set((s) => ({
      activeRunsByStage: {
        ...s.activeRunsByStage,
        [run.stage]: run,
      },
      streamTextByRunId: {
        ...s.streamTextByRunId,
        [run.runId]: run.streamPreview || s.streamTextByRunId[run.runId] || "",
      },
    }));
  },

  handleIdeaSseEvent: (projectId, eventType, payload) => {
    const curIdeaId = get().currentIdeaId;
    const evIdeaId = typeof payload.ideaId === "string" ? payload.ideaId : undefined;
    const runId = typeof payload.runId === "string" ? payload.runId : undefined;
    const stage = payload.stage as IdeaStage | undefined;

    if (eventType === "idea.run.chunk" && runId) {
      const delta = typeof payload.delta === "string" ? payload.delta : "";
      const bytesReceived =
        typeof payload.bytesReceived === "number" ? payload.bytesReceived : undefined;
      set((s) => {
        const nextStream = ((s.streamTextByRunId[runId] || "") + delta).slice(-12000);
        const curRun = stage ? s.activeRunsByStage[stage] : undefined;
        return {
          streamTextByRunId: { ...s.streamTextByRunId, [runId]: nextStream },
          ...(curRun && curRun.runId === runId && bytesReceived !== undefined
            ? {
                activeRunsByStage: {
                  ...s.activeRunsByStage,
                  [stage!]: { ...curRun, bytesReceived },
                },
              }
            : {}),
        };
      });
      return;
    }

    if (eventType === "idea.run.heartbeat" && runId) {
      set((s) => ({
        heartbeatByRunId: {
          ...s.heartbeatByRunId,
          [runId]: {
            elapsedSec: Number(payload.elapsedSec) || 0,
            bytesReceived: Number(payload.bytesReceived) || 0,
          },
        },
      }));
      return;
    }

    if (eventType === "idea.run.progress" && runId && stage) {
      set((s) => {
        const existing = s.activeRunsByStage[stage];
        if (!existing || existing.runId !== runId) return s;
        return {
          activeRunsByStage: {
            ...s.activeRunsByStage,
            [stage]: {
              ...existing,
              status: "RUNNING",
              phase: (payload.phase as AgentRunRecord["phase"]) || existing.phase,
              phaseText:
                typeof payload.phaseText === "string"
                  ? payload.phaseText
                  : existing.phaseText,
              progressPct:
                typeof payload.progressPct === "number"
                  ? payload.progressPct
                  : existing.progressPct,
              clipProgress:
                (payload.clipProgress as AgentRunRecord["clipProgress"]) ??
                existing.clipProgress,
              loadedSkills:
                (payload.loadedSkills as AgentRunRecord["loadedSkills"]) ??
                existing.loadedSkills,
            },
          },
        };
      });
      return;
    }

    if (eventType === "idea.run.completed" || eventType === "idea.run.failed") {
      if (stage) {
        set((s) => {
          const next = { ...s.activeRunsByStage };
          if (next[stage]?.runId === runId) {
            delete next[stage];
          }
          return { activeRunsByStage: next };
        });
      }
      if (!evIdeaId || evIdeaId === curIdeaId) {
        void get().refreshCurrentBundle(projectId);
      } else {
        void api.listIdeas(projectId).then((r) => set({ ideas: r.ideas })).catch(() => {});
      }
      return;
    }

    if (eventType === "idea.updated" || eventType === "idea.run.started") {
      if (!evIdeaId || evIdeaId === curIdeaId) {
        void get().refreshCurrentBundle(projectId);
      } else {
        void api.listIdeas(projectId).then((r) => set({ ideas: r.ideas })).catch(() => {});
      }
    }
  },
}));
