import { trDom } from "./utils/uiLang";
import type {
  ActiveStyleProfile,
  AgentEngineId,
  AgentRunRecord,
  AgentStatusInfo,
  AssembleEpisodeRequest,
  AssetRecord,
  CanvasEdge,
  CanvasNode,
  CanvasState,
  CanvasSyncClipStatus,
  CompositeQuoteRequest,
  CompositeQuoteResponse,
  CompositeResultRecord,
  CompositeRunRequest,
  EpisodeAssemblyRecord,
  EpisodeMeta,
  FilmLookPreset,
  IdeaDocumentMeta,
  IdeaPlatform,
  IdeaStage,
  IdeaStageParams,
  IdeaStageVersion,
  IdeaSummary,
  IdeaTextStagePayload,
  IdeaVideoEngine,
  JobRecord,
  KeyframeGenerateRequest,
  KeyframeQuoteRequest,
  KeyframeQuoteResponse,
  Manifest,
  NodeOriginMeta,
  Preset,
  ProjectMeta,
  ProjectSettings,
  PromptPackPayload,
  QuoteResult,
  RenoiseSubjectItem,
  RenoiseSubjectKind,
  ResolvedProjectStyleContext,
  RevisionProposal,
  ShotKeyframeTake,
  StoryboardPayload,
  StyleLibraryFile,
  TakeRecord,
  VideoAnalysis,
} from "@studio/shared";

export interface PipelineTakeItem {
  projectId: string;
  episodeId: string;
  episodeName: string;
  nodeId: string;
  nodeLabel: string;
  selected: boolean;
  originMeta?: NodeOriginMeta;
  take: TakeRecord;
}

export interface RenoiseMediaItem {
  id: string;
  materialRef?: string;
  name?: string;
  title?: string;
  kind?: "image" | "video" | "audio" | string;
  mimeType?: string;
  url?: string;
  thumbUrl?: string;
  thumbnailUrl?: string;
  previewUrl?: string;
  duration?: number;
  width?: number;
  height?: number;
  createdAt?: string;
  [key: string]: unknown;
}

export interface ScriptFileEntry {
  source: "project_scripts" | "world_bible";
  label: string;
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface IdeaBundleResponse {
  meta: IdeaDocumentMeta;
  stages: {
    prose: IdeaStageVersion<IdeaTextStagePayload> | null;
    script: IdeaStageVersion<IdeaTextStagePayload> | null;
    storyboard: IdeaStageVersion<StoryboardPayload> | null;
    prompts: IdeaStageVersion<PromptPackPayload> | null;
  };
  pendingProposal: RevisionProposal | null;
  recentRuns: AgentRunRecord[];
}

export interface HealthInfo {
  ok: boolean;
  service: string;
  nodeVersion: string;
  providerMode: "mock" | "live";
  veniceConfigured: boolean;
  renoiseConfigured: boolean;
  renoiseMcpUrl?: string;
  presetCount: number;
  tools: {
    ffmpeg: string | null;
    ffprobe: string | null;
    ytdlp: string | null;
  };
}

export interface WorkflowTemplateInfo {
  id: string;
  category: string;
  categoryEn?: string;
  name: string;
  nameEn?: string;
  summary: string;
  summaryEn?: string;
  estimatedUsdHint: string;
  estimatedUsdHintEn?: string;
  badge?: string;
  badgeEn?: string;
  accent?: string;
  flowPreview: string[];
  flowPreviewEn?: string[];
}

export interface VeniceAccountSnapshot {
  accessPermitted: boolean;
  apiTier: { id: string; isCharged: boolean } | null;
  balances: {
    USD: number | null;
    DIEM: number | null;
    BUNDLED_CREDITS: number | null;
  };
  keyExpiration: string | null;
  nextEpochBegins: string | null;
  modelLimitCount: number;
}

export interface VeniceStatusInfo {
  configured: boolean;
  providerMode: "mock" | "live";
  baseUrl: string;
  checkedAt?: string;
  account?: VeniceAccountSnapshot;
  probeError?: string;
}

export interface RenoiseStatusInfo {
  connected: boolean;
  expired: boolean;
  authMethod: "oauth" | "api_key" | "none";
  mcpUrl: string;
  connectedAt?: string;
  expiresAt?: string;
  scope?: string;
  account?: unknown;
  probeError?: string;
}

export interface ProjectSummary {
  projectId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  activeAnalysisId: string | null;
  episodeCount?: number;
}

export interface ProjectStateResponse {
  project: ProjectMeta;
  episodes: EpisodeMeta[];
  episodeId: string;
  revision: number;
  nodeCount: number;
  edgeCount: number;
  pendingApprovals: JobRecord[];
  activeJobs: JobRecord[];
  recentJobs: JobRecord[];
  analyses: VideoAnalysis[];
  manifest: Manifest;
  activeStyle?: ResolvedProjectStyleContext;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}

const AUTH_TOKEN_STORAGE_KEY = "free_studio_auth_token";

export function getStudioAuthToken(): string {
  try {
    return (localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setStudioAuthToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, clean);
    else localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function appendAuthTokenToUrl(rawUrl: string): string {
  // 認證一律透過同源 fsc_auth HttpOnly Cookie 傳遞，不在 URL query 附加 ?token= 以避免殘留於瀏覽紀錄與代理日誌
  return rawUrl;
}

export async function establishAuthSession(): Promise<void> {
  await requestJson<{ ok: boolean }>("/api/auth/session", { method: "POST" });
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getStudioAuthToken();
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (res.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("studio:auth-required"));
  }
  if (!res.ok && res.status !== 202) {
    const errObj = data?.error || {};
    throw new ApiError(
      errObj.code || "HTTP_ERROR",
      errObj.message || trDom(`請求失敗 (${res.status})`, `Request failed (${res.status})`),
      res.status,
      errObj.details
    );
  }
  return data as T;
}

export const api = {
  getHealth: () => requestJson<HealthInfo>("/api/health"),

  setProviderMode: (mode: "mock" | "live") =>
    requestJson<{ ok: boolean; providerMode: "mock" | "live" }>(
      "/api/system/provider-mode",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      }
    ),

  getPresets: () => requestJson<{ presets: Preset[] }>("/api/presets"),

  getTemplates: () => requestJson<{ templates: WorkflowTemplateInfo[] }>("/api/templates"),

  getStyles: () => requestJson<StyleLibraryFile>("/api/styles"),

  getProjectStyle: (projectId: string) =>
    requestJson<ResolvedProjectStyleContext>(
      `/api/projects/${encodeURIComponent(projectId)}/style`
    ),

  updateProjectStyle: (projectId: string, patch: Partial<ActiveStyleProfile>) =>
    requestJson<ResolvedProjectStyleContext>(
      `/api/projects/${encodeURIComponent(projectId)}/style`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }
    ),

  saveCustomFilmLook: (
    projectId: string,
    look: Partial<FilmLookPreset> & { name: string }
  ) =>
    requestJson<{ look: FilmLookPreset; context: ResolvedProjectStyleContext }>(
      `/api/projects/${encodeURIComponent(projectId)}/style/custom`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(look),
      }
    ),

  deleteCustomFilmLook: (projectId: string, lookId: string) =>
    requestJson<ResolvedProjectStyleContext>(
      `/api/projects/${encodeURIComponent(projectId)}/style/custom/${encodeURIComponent(lookId)}`,
      { method: "DELETE" }
    ),

  addStyleToCanvas: (
    projectId: string,
    expectedRevision: number,
    episodeId?: string
  ) =>
    requestJson<{ canvas: CanvasState; createdNodeIds: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/style/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision, episodeId }),
      }
    ),

  getVeniceStatus: (probe = false) =>
    requestJson<VeniceStatusInfo>(`/api/venice/status${probe ? "?probe=true" : ""}`),

  getRenoiseStatus: (probe = false) =>
    requestJson<RenoiseStatusInfo>(`/api/renoise/status${probe ? "?probe=true" : ""}`),

  startRenoiseOAuth: (origin: string, mcpUrl?: string) =>
    requestJson<{ authorizeUrl: string; redirectUri: string; mcpUrl: string }>(
      "/api/renoise/oauth/start",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ origin, mcpUrl }),
      }
    ),

  disconnectRenoise: () =>
    requestJson<{ ok: boolean }>("/api/renoise/disconnect", { method: "POST" }),

  applyTemplate: (
    projectId: string,
    templateId: string,
    expectedRevision: number,
    episodeId?: string
  ) =>
    requestJson<{
      canvas: CanvasState;
      templateName: string;
      createdNodeIds: string[];
      createdEdgeIds: string[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/templates/${encodeURIComponent(
        templateId
      )}/apply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedRevision,
          episodeId,
          updatedBy: "web-template",
        }),
      }
    ),

  listProjects: () => requestJson<{ projects: ProjectSummary[] }>("/api/projects"),

  createProject: (name: string) =>
    requestJson<{ project: ProjectMeta; canvas: CanvasState }>("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),

  listEpisodes: (projectId: string) =>
    requestJson<{ episodes: EpisodeMeta[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/episodes`
    ),

  createEpisode: (projectId: string, name: string, copyAssetNodes = false) =>
    requestJson<{ episode: EpisodeMeta; episodes: EpisodeMeta[]; canvas: CanvasState }>(
      `/api/projects/${encodeURIComponent(projectId)}/episodes`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, copyAssetNodes }),
      }
    ),

  renameEpisode: (projectId: string, episodeId: string, name: string) =>
    requestJson<{ episode: EpisodeMeta; episodes: EpisodeMeta[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(episodeId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      }
    ),

  deleteEpisode: (projectId: string, episodeId: string) =>
    requestJson<{ deleted: boolean; episodes: EpisodeMeta[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(episodeId)}`,
      { method: "DELETE" }
    ),

  getProjectState: (projectId: string, episodeId?: string) =>
    requestJson<ProjectStateResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/state${
        episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""
      }`
    ),

  updateSettings: (projectId: string, settings: Partial<ProjectSettings>) =>
    requestJson<{ project: ProjectMeta }>(
      `/api/projects/${encodeURIComponent(projectId)}/settings`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      }
    ),

  getCanvas: (projectId: string, episodeId?: string) =>
    requestJson<CanvasState>(
      `/api/projects/${encodeURIComponent(projectId)}/canvas${
        episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""
      }`
    ),

  patchCanvas: (
    projectId: string,
    body: {
      expectedRevision: number;
      episodeId?: string;
      updatedBy?: string;
      upsertNodes?: CanvasNode[];
      deleteNodeIds?: string[];
      upsertEdges?: CanvasEdge[];
      deleteEdgeIds?: string[];
    }
  ) =>
    requestJson<{ canvas: CanvasState }>(
      `/api/projects/${encodeURIComponent(projectId)}/canvas`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedBy: "web-ui", ...body }),
      }
    ),

  autoAttachCameraCards: (
    projectId: string,
    body: {
      expectedRevision: number;
      episodeId?: string;
      promptNodeId: string;
      replaceExisting?: boolean;
      updatedBy?: string;
    }
  ) =>
    requestJson<{
      canvas: CanvasState;
      revision: number;
      createdNodeIds: string[];
      createdEdgeIds: string[];
      matchedCount: number;
      segmentCount: number;
    }>(`/api/projects/${encodeURIComponent(projectId)}/canvas/auto-camera-cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updatedBy: "web-ui", ...body }),
    }),

  restorePromptVersion: (
    projectId: string,
    body: {
      expectedRevision: number;
      episodeId?: string;
      promptNodeId: string;
      targetVersion: number;
      restoreCameraCards?: boolean;
      updatedBy?: string;
    }
  ) =>
    requestJson<{
      canvas: CanvasState;
      revision: number;
      restoredVersion: number;
      backupVersion: number;
      restoredCameraNodeIds: string[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/canvas/restore-prompt-version`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updatedBy: "web-ui", ...body }),
    }),

  uploadAsset: (projectId: string, formData: FormData) =>
    requestJson<{ asset: unknown; nodeId?: string; revision: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets/upload`,
      { method: "POST", body: formData }
    ),

  importRenoiseMap: (
    projectId: string,
    materialMap: Record<string, unknown>,
    addToCanvas = true,
    episodeId?: string
  ) =>
    requestJson<{ importedCount: number; revision: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets/import-renoise-map`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ materialMap, addToCanvas, episodeId }),
      }
    ),

  analyzeVideoUrlOrPath: (
    projectId: string,
    payload: {
      sourceUrl?: string;
      localVideoPath?: string;
      sceneThreshold?: number;
      minShotDurationSec?: number;
    }
  ) =>
    requestJson<VideoAnalysis>(
      `/api/projects/${encodeURIComponent(projectId)}/replication/analyze`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    ),

  analyzeVideoUpload: (projectId: string, formData: FormData) =>
    requestJson<VideoAnalysis>(
      `/api/projects/${encodeURIComponent(projectId)}/replication/analyze`,
      { method: "POST", body: formData }
    ),

  buildCanvasFromAnalysis: (
    projectId: string,
    analysisId: string,
    payload: {
      expectedRevision: number;
      episodeId?: string;
      includeImageNodes: boolean;
      includeVideoNodes: boolean;
      defaultVideoPresetId?: string;
      defaultImagePresetId?: string;
    }
  ) =>
    requestJson<{ revision: number; createdNodeIds: string[]; createdEdgeIds: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/replication/${encodeURIComponent(
        analysisId
      )}/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedBy: "web-ui", ...payload }),
      }
    ),

  quoteNode: (projectId: string, nodeId: string, episodeId?: string) =>
    requestJson<QuoteResult>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}/quote${
        episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""
      }`,
      { method: "POST" }
    ),

  runNode: (
    projectId: string,
    nodeId: string,
    options: { episodeId?: string; autoApproveFromUi?: boolean; dryRun?: boolean; note?: string } = {}
  ) =>
    requestJson<{ job?: JobRecord; quote: QuoteResult; approvalRequired?: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/nodes/${encodeURIComponent(nodeId)}/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedBy: "web-ui",
          autoApproveFromUi: true,
          ...options,
        }),
      }
    ),

  approveJob: (projectId: string, jobId: string) =>
    requestJson<{ job: JobRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}/approve`,
      { method: "POST" }
    ),

  rejectJob: (projectId: string, jobId: string, reason?: string) =>
    requestJson<{ job: JobRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      }
    ),

  promoteMaster: (
    projectId: string,
    nodeId: string,
    takeId: string,
    masterFileName?: string,
    episodeId?: string
  ) =>
    requestJson<{ promoted: boolean; masterPath: string; httpUrl: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/promote-master`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId, takeId, masterFileName, episodeId }),
      }
    ),

  // === Phase 4A: 想法演變 (Idea Evolution) 與雙引擎調度 ===
  getAgentsStatus: (refresh = false) =>
    requestJson<{ agents: AgentStatusInfo[] }>(
      `/api/agents/status${refresh ? "?refresh=true" : ""}`
    ),

  listScriptsFiles: (projectId: string) =>
    requestJson<{ files: ScriptFileEntry[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/scripts-files`
    ),

  readScriptFileContent: (projectId: string, filePath: string) =>
    requestJson<{ path: string; content: string; sizeBytes: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/scripts-files/content?path=${encodeURIComponent(
        filePath
      )}`
    ),

  listIdeas: (projectId: string) =>
    requestJson<{ ideas: IdeaSummary[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas`
    ),

  createIdea: (
    projectId: string,
    title: string,
    stageParams?: IdeaStageParams,
    episodeId?: string
  ) =>
    requestJson<{ meta: IdeaDocumentMeta }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, stageParams, episodeId }),
      }
    ),

  getIdeaBundle: (projectId: string, ideaId: string) =>
    requestJson<IdeaBundleResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(ideaId)}`
    ),

  getIdeaStageVersion: <T = unknown>(
    projectId: string,
    ideaId: string,
    stage: IdeaStage,
    ver: number
  ) =>
    requestJson<{ version: IdeaStageVersion<T> }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/stages/${stage}/versions/${ver}`
    ),

  patchIdeaStage: (
    projectId: string,
    ideaId: string,
    stage: IdeaStage,
    body: Record<string, unknown>
  ) =>
    requestJson<{ meta: IdeaDocumentMeta; version: IdeaStageVersion }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/stages/${stage}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  submitIdeaRun: (
    projectId: string,
    ideaId: string,
    body: {
      stage: IdeaStage;
      kind?: "generate" | "revise_storyboard" | "compile_prompts";
      engine: AgentEngineId;
      model?: string;
      profile?: string;
      inputSource?: "upstream" | "paste" | "file";
      inputFilePath?: string;
      inputText?: string;
      stageParams?: IdeaStageParams;
      globalComment?: string;
      shotComments?: Record<string, string>;
      allowAdjacent?: boolean;
      clipIds?: string[];
      targetPlatformOverride?: "auto" | IdeaPlatform;
    }
  ) =>
    requestJson<{ run: AgentRunRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(ideaId)}/runs`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  getIdeaRun: (projectId: string, ideaId: string, runId: string) =>
    requestJson<{ run: AgentRunRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/runs/${encodeURIComponent(runId)}`
    ),

  cancelIdeaRun: (projectId: string, ideaId: string, runId: string) =>
    requestJson<{ run: AgentRunRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/runs/${encodeURIComponent(runId)}/cancel`,
      { method: "POST" }
    ),

  retryIdeaRun: (
    projectId: string,
    ideaId: string,
    runId: string,
    overrides: {
      overrideEngine?: AgentEngineId;
      overrideModel?: string;
      overrideProfile?: string;
      clipIds?: string[];
    } = {}
  ) =>
    requestJson<{ run: AgentRunRecord }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/runs/${encodeURIComponent(runId)}/retry`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(overrides),
      }
    ),

  applyIdeaProposal: (
    projectId: string,
    ideaId: string,
    proposalId: string,
    body: {
      expectedIdeaRevision: number;
      acceptedTargetIndices: number[];
      acceptedAdjacentIndices: number[];
      forceOverwriteShotIds?: string[];
    }
  ) =>
    requestJson<{ meta: IdeaDocumentMeta; version: IdeaStageVersion<StoryboardPayload> }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/proposals/${encodeURIComponent(proposalId)}/apply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  rejectIdeaProposal: (projectId: string, ideaId: string, proposalId: string) =>
    requestJson<{ meta: IdeaDocumentMeta; rejected: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/proposals/${encodeURIComponent(proposalId)}/reject`,
      { method: "POST" }
    ),

  overridePromptWarnings: (
    projectId: string,
    ideaId: string,
    body: {
      expectedIdeaRevision: number;
      clipId: string;
      warningCodes: string[];
      note?: string;
    }
  ) =>
    requestJson<{ meta: IdeaDocumentMeta; version: IdeaStageVersion<PromptPackPayload> }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/prompts/override-warnings`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  rebindClipPrompt: (
    projectId: string,
    ideaId: string,
    body: {
      expectedIdeaRevision: number;
      clipId: string;
      targetPlatform: IdeaPlatform;
      targetEngine?: IdeaVideoEngine;
    }
  ) =>
    requestJson<{ meta: IdeaDocumentMeta; version: IdeaStageVersion<PromptPackPayload> }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/prompts/rebind`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  getIdeaCanvasSyncStatus: (projectId: string, ideaId: string, episodeId?: string) =>
    requestJson<{ promptVersion: number; clips: CanvasSyncClipStatus[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/canvas-sync-status${
        episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""
      }`
    ),

  exportIdeaPromptsToCanvas: (
    projectId: string,
    ideaId: string,
    body: {
      expectedRevision: number;
      episodeId?: string;
      clipIds: string[];
      updatedBy?: string;
    }
  ) =>
    requestJson<{
      canvas: CanvasState;
      revision: number;
      exportedClipIds: string[];
      createdNodeIds: string[];
      createdEdgeIds: string[];
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/prompts/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  listProjectTakes: (projectId: string, episodeId = "all") =>
    requestJson<{ takes: PipelineTakeItem[]; total: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/takes?episodeId=${encodeURIComponent(
        episodeId
      )}`
    ),

  testTelegramNotify: (projectId: string) =>
    requestJson<{ sent: boolean; skippedReason?: string; message?: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/notifications/test`,
      { method: "POST" }
    ),

  searchRenoiseMedia: (params?: {
    query?: string;
    kind?: "video" | "image" | "audio";
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.query) qs.set("query", params.query);
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<unknown>(`/api/renoise/media${suffix}`);
  },

  // === Phase 5: 視覺首幀牆 × 雙庫合圖減負 × FFmpeg 單集串片 ===
  quoteShotKeyframes: async (
    projectId: string,
    ideaId: string,
    body: KeyframeQuoteRequest
  ): Promise<KeyframeQuoteResponse> => {
    const raw = await requestJson<
      KeyframeQuoteResponse | { quote: KeyframeQuoteResponse }
    >(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/keyframes/quote`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    return "quote" in raw && raw.quote ? raw.quote : (raw as KeyframeQuoteResponse);
  },

  generateShotKeyframes: (
    projectId: string,
    ideaId: string,
    body: KeyframeGenerateRequest
  ) =>
    requestJson<{
      generated: Array<{
        shotId: string;
        shotNumber: string;
        keyframe: ShotKeyframeTake;
      }>;
      ideaRevision: number;
      totalCreditsCharged?: number;
      totalEstimatedUsd?: number;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/keyframes/generate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  selectShotKeyframe: (
    projectId: string,
    ideaId: string,
    shotId: string,
    keyframeId: string
  ) =>
    requestJson<{
      shotId: string;
      selectedKeyframeId: string;
      ideaRevision: number;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/shots/${encodeURIComponent(shotId)}/keyframe-select`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyframeId }),
      }
    ),

  exportKeyframesToCanvas: (
    projectId: string,
    ideaId: string,
    body: {
      expectedRevision: number;
      episodeId?: string;
      shotIds?: string[];
      updatedBy?: string;
    }
  ) =>
    requestJson<{ canvas: CanvasState; createdNodeIds: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/ideas/${encodeURIComponent(
        ideaId
      )}/keyframes/to-canvas`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedBy: "web-keyframe-wall", ...body }),
      }
    ),

  listAssemblies: async (
    projectId: string
  ): Promise<{ assemblies: EpisodeAssemblyRecord[] }> => {
    const raw = await requestJson<
      EpisodeAssemblyRecord[] | { assemblies?: EpisodeAssemblyRecord[] }
    >(`/api/projects/${encodeURIComponent(projectId)}/assemblies`);
    return {
      assemblies: Array.isArray(raw) ? raw : raw.assemblies ?? [],
    };
  },

  assembleEpisodeVideo: async (
    projectId: string,
    body: AssembleEpisodeRequest
  ): Promise<EpisodeAssemblyRecord> => {
    const raw = await requestJson<
      EpisodeAssemblyRecord | { assembly?: EpisodeAssemblyRecord }
    >(`/api/projects/${encodeURIComponent(projectId)}/assemblies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return "assembly" in raw && raw.assembly
      ? raw.assembly
      : (raw as EpisodeAssemblyRecord);
  },

  deleteAssembly: async (
    projectId: string,
    assemblyId: string
  ): Promise<{ assemblies: EpisodeAssemblyRecord[] }> => {
    const raw = await requestJson<
      EpisodeAssemblyRecord[] | { assemblies?: EpisodeAssemblyRecord[] }
    >(
      `/api/projects/${encodeURIComponent(projectId)}/assemblies/${encodeURIComponent(
        assemblyId
      )}`,
      { method: "DELETE" }
    );
    return {
      assemblies: Array.isArray(raw) ? raw : raw.assemblies ?? [],
    };
  },

  listRenoiseSubjects: async (params?: {
    kind?: RenoiseSubjectKind;
    query?: string;
    limit?: number;
  }): Promise<{ items: RenoiseSubjectItem[]; rawText?: string }> => {
    const qs = new URLSearchParams();
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.query) qs.set("query", params.query);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const raw = await requestJson<
      RenoiseSubjectItem[] | { items?: RenoiseSubjectItem[]; rawText?: string }
    >(`/api/renoise/subjects${suffix}`);
    if (Array.isArray(raw)) return { items: raw };
    return { items: raw.items ?? [], rawText: raw.rawText };
  },

  mutateRenoiseSubjects: (subjects: Array<Record<string, unknown>>) =>
    requestJson<{ result: unknown; items: RenoiseSubjectItem[] }>(
      "/api/renoise/subjects",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjects }),
      }
    ),

  getRenoiseMaterialThumbUrl: (materialRef: string): string =>
    appendAuthTokenToUrl(
      `/api/renoise/material-thumb/${encodeURIComponent(materialRef)}`
    ),

  listComposites: async (
    projectId: string
  ): Promise<{ composites: CompositeResultRecord[] }> => {
    const raw = await requestJson<
      CompositeResultRecord[] | { composites?: CompositeResultRecord[] }
    >(`/api/projects/${encodeURIComponent(projectId)}/production/composites`);
    return {
      composites: Array.isArray(raw) ? raw : raw.composites ?? [],
    };
  },

  quoteComposite: async (
    projectId: string,
    body: CompositeQuoteRequest
  ): Promise<CompositeQuoteResponse> => {
    const raw = await requestJson<
      CompositeQuoteResponse | { quote?: CompositeQuoteResponse }
    >(
      `/api/projects/${encodeURIComponent(projectId)}/production/composite/quote`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    return "quote" in raw && raw.quote ? raw.quote : (raw as CompositeQuoteResponse);
  },

  runComposite: (projectId: string, body: CompositeRunRequest) =>
    requestJson<{
      composite: CompositeResultRecord;
      asset: AssetRecord;
      canvas?: CanvasState;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/production/composite/run`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),
};
