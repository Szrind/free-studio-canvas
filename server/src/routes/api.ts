import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ActiveStyleProfilePatchSchema,
  AnalyzeVideoRequestSchema,
  AssetRoleSchema,
  BuildCanvasFromAnalysisRequestSchema,
  FilmLookPresetSchema,
  PatchCanvasRequestSchema,
  ProjectSettingsPatchSchema,
  StudioError,
} from "@studio/shared";
import { REPO_ROOT } from "../config.js";
import {
  buildCameraNodesForPrompt,
  findLinkedCameraCardsForPrompt,
} from "../core/cameraCardsHelper.js";
import {
  enrichJobsWithContinuity,
  resolveJobContinuityContext,
} from "../core/continuityResolver.js";
import { probeToolVersion } from "../core/execTool.js";
import type { StudioEventBus } from "../core/eventBus.js";
import type { JobRunner } from "../core/jobRunner.js";
import type { ReplicationService } from "../core/replicationService.js";
import type { ProjectStore } from "../core/store.js";
import type { IdeaStore } from "../core/ideaStore.js";
import type { AgentRunManager } from "../core/agentRunManager.js";
import type { RenoiseAuthManager } from "../providers/renoiseAuth.js";
import type { RenoiseMcpClient } from "../providers/renoiseMcpClient.js";

export interface TelegramNotifierLike {
  sendTestNotification(
    projectId: string
  ): Promise<{ sent: boolean; skippedReason?: string; message?: string }>;
}

export interface RouteDeps {
  store: ProjectStore;
  eventBus: StudioEventBus;
  replication: ReplicationService;
  jobRunner: JobRunner;
  renoiseAuth: RenoiseAuthManager;
  renoiseClient: RenoiseMcpClient;
  ideaStore?: IdeaStore;
  agentRunManager?: AgentRunManager;
  telegramNotifier?: TelegramNotifierLike;
}

function guessContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".json": "application/json; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function getMultipartField(fields: unknown, key: string): string | undefined {
  if (!fields || typeof fields !== "object") return undefined;
  const entry = (fields as Record<string, unknown>)[key];
  const single = Array.isArray(entry) ? entry[0] : entry;
  if (single && typeof single === "object" && "value" in single) {
    const val = (single as { value?: unknown }).value;
    if (typeof val === "string" && val.length > 0) return val;
  }
  return undefined;
}

export async function registerApiRoutes(
  app: FastifyInstance,
  deps: RouteDeps
): Promise<void> {
  const {
    store,
    eventBus,
    replication,
    jobRunner,
    renoiseAuth,
    renoiseClient,
    ideaStore,
    telegramNotifier,
  } = deps;

  // === 1. 健康檢查與外部預設模型清單 ===
  app.get("/api/health", async () => {
    const [ffmpegVer, ffprobeVer, ytdlpVer, presets, renoiseStatus] = await Promise.all([
      probeToolVersion(store.config.ffmpegPath, "-version"),
      probeToolVersion(store.config.ffprobePath, "-version"),
      probeToolVersion(store.config.ytdlpPath, "--version"),
      store.loadPresets().catch(() => null),
      renoiseAuth.getStatus().catch(() => ({
        connected: false,
        expired: false,
        authMethod: "none" as const,
        mcpUrl: store.config.renoiseMcpUrl,
      })),
    ]);
    return {
      ok: true,
      service: "studio-canvas",
      nodeVersion: process.version,
      providerMode: store.config.providerMode,
      bindHost: store.config.bindHost,
      port: store.config.port,
      veniceConfigured: Boolean(store.config.veniceApiKey),
      renoiseConfigured: Boolean(renoiseStatus.connected),
      renoiseMcpUrl: renoiseStatus.mcpUrl,
      presetCount: presets?.presets.length ?? 0,
      tools: {
        ffmpeg: ffmpegVer,
        ffprobe: ffprobeVer,
        ytdlp: ytdlpVer,
      },
    };
  });

  app.get("/api/presets", async () => {
    return store.loadPresets();
  });

  app.get("/api/templates", async () => {
    return store.loadTemplates();
  });

  app.get("/api/styles", async () => {
    return store.loadStyleLibrary();
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/style", async (req) => {
    return store.resolveProjectStyleContext(req.params.id);
  });

  app.put<{ Params: { id: string } }>("/api/projects/:id/style", async (req) => {
    const body = ActiveStyleProfilePatchSchema.parse(req.body ?? {});
    return store.updateProjectStyleProfile(req.params.id, body);
  });

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/style/custom",
    async (req, reply) => {
      const BodySchema = FilmLookPresetSchema.partial().extend({
        name: z.string().min(1, "自訂電影風格名稱不可為空"),
      });
      const body = BodySchema.parse(req.body ?? {});
      const saved = await store.upsertCustomFilmLook(req.params.id, body);
      return reply.code(201).send(saved);
    }
  );

  app.delete<{ Params: { id: string; lookId: string } }>(
    "/api/projects/:id/style/custom/:lookId",
    async (req) => {
      return store.deleteCustomFilmLook(req.params.id, req.params.lookId);
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/style/to-canvas",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().optional(),
        updatedBy: z.string().optional(),
      });
      const body = BodySchema.parse(req.body ?? {});
      return store.addActiveStyleToCanvas(
        req.params.id,
        body.expectedRevision,
        body.episodeId,
        body.updatedBy || "web-style"
      );
    }
  );

  app.post<{ Params: { id: string; templateId: string } }>(
    "/api/projects/:id/templates/:templateId/apply",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().optional(),
        updatedBy: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      return store.applyWorkflowTemplate(
        req.params.id,
        req.params.templateId,
        body.expectedRevision,
        body.updatedBy || "web-template",
        body.episodeId
      );
    }
  );

  // 安全切換 MOCK 零費 / LIVE 正式扣費模式（即時生效並持久化至本地 .env）
  app.post("/api/system/provider-mode", async (req) => {
    const BodySchema = z.object({ mode: z.enum(["mock", "live"]) });
    const { mode } = BodySchema.parse(req.body);
    if (mode === "live") {
      const renoiseStatus = await renoiseAuth.getStatus().catch(() => ({ connected: false }));
      const hasAnyMediaProvider = Boolean(store.config.veniceApiKey) || Boolean(renoiseStatus.connected);
      if (!hasAnyMediaProvider) {
        throw new StudioError(
          "VALIDATION_ERROR",
          "無法切換至 LIVE 正式模式：請先在 .env 設定 VENICE_API_KEY 或於網頁「平台餘額」連接 Renoise OAuth。",
          400
        );
      }
    }
    store.config.providerMode = mode;
    const envPath = path.join(REPO_ROOT, ".env");
    try {
      const raw = await fsp.readFile(envPath, "utf8");
      const updated = /^PROVIDER_MODE=.*$/m.test(raw)
        ? raw.replace(/^PROVIDER_MODE=.*$/m, `PROVIDER_MODE=${mode}`)
        : `${raw.trimEnd()}\nPROVIDER_MODE=${mode}\n`;
      await fsp.writeFile(envPath, updated, "utf8");
    } catch {
      // 若 .env 不存在則僅保留記憶體狀態
    }
    return { ok: true, providerMode: mode };
  });

  // 查詢 Venice 連線狀態與實時餘額（免費唯讀呼叫 /api_keys/rate_limits，絕不暴露 API Key）
  app.get<{ Querystring: { probe?: string } }>("/api/venice/status", async (req) => {
    const configured = Boolean(store.config.veniceApiKey);
    const base = {
      configured,
      providerMode: store.config.providerMode,
      baseUrl: store.config.veniceBaseUrl,
    };
    if (!configured || req.query.probe !== "true") {
      return base;
    }

    const checkedAt = new Date().toISOString();
    try {
      const res = await fetch(`${store.config.veniceBaseUrl}/api_keys/rate_limits`, {
        headers: {
          Authorization: `Bearer ${store.config.veniceApiKey}`,
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const errTxt = (await res.text()).slice(0, 200);
        return {
          ...base,
          checkedAt,
          probeError: `Venice /api_keys/rate_limits 回傳 ${res.status}：${errTxt}`,
        };
      }
      const json = (await res.json()) as {
        data?: {
          accessPermitted?: boolean;
          apiTier?: { id?: string; isCharged?: boolean } | null;
          balances?: {
            USD?: number;
            DIEM?: number;
            BUNDLED_CREDITS?: number;
          };
          keyExpiration?: string | null;
          nextEpochBegins?: string | null;
          rateLimits?: unknown[];
        };
      };
      const d = json.data ?? {};
      const numOrNull = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? v : null;
      return {
        ...base,
        checkedAt,
        account: {
          accessPermitted: Boolean(d.accessPermitted ?? true),
          apiTier: d.apiTier?.id
            ? { id: String(d.apiTier.id), isCharged: Boolean(d.apiTier.isCharged) }
            : null,
          balances: {
            USD: numOrNull(d.balances?.USD),
            DIEM: numOrNull(d.balances?.DIEM),
            BUNDLED_CREDITS: numOrNull(d.balances?.BUNDLED_CREDITS),
          },
          keyExpiration: typeof d.keyExpiration === "string" ? d.keyExpiration : null,
          nextEpochBegins: typeof d.nextEpochBegins === "string" ? d.nextEpochBegins : null,
          modelLimitCount: Array.isArray(d.rateLimits) ? d.rateLimits.length : 0,
        },
      };
    } catch (err) {
      return {
        ...base,
        checkedAt,
        probeError: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // 查詢 Venice 線上即時模型目錄（零扣費）
  app.get("/api/venice/models", async () => {
    const headers: Record<string, string> = {};
    if (store.config.veniceApiKey) {
      headers.Authorization = `Bearer ${store.config.veniceApiKey}`;
    }
    const [imgRes, editRes, vidRes] = await Promise.all([
      fetch(`${store.config.veniceBaseUrl}/models?type=image`, { headers }),
      fetch(`${store.config.veniceBaseUrl}/models?type=inpaint`, { headers }),
      fetch(`${store.config.veniceBaseUrl}/models?type=video`, { headers }),
    ]);
    const [imgJson, editJson, vidJson] = (await Promise.all([
      imgRes.json(),
      editRes.json(),
      vidRes.json(),
    ])) as Array<{ data?: Array<{ id: string }> }>;
    return {
      imageCount: imgJson.data?.length ?? 0,
      editCount: editJson.data?.length ?? 0,
      videoCount: vidJson.data?.length ?? 0,
      sampleVideoIds: (vidJson.data ?? []).slice(0, 20).map((m) => m.id),
    };
  });

  // === 1.5 Renoise 官方 OAuth 2.1 一鍵授權與 MCP 零扣費探測 ===
  app.get<{ Querystring: { probe?: string } }>("/api/renoise/status", async (req) => {
    const status = await renoiseAuth.getStatus();
    if (status.connected && req.query.probe === "true") {
      try {
        const account = await renoiseClient.getAccount();
        return { ...status, account };
      } catch (err) {
        const refreshedStatus = await renoiseAuth.getStatus();
        return {
          ...refreshedStatus,
          probeError: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return status;
  });

  app.post("/api/renoise/oauth/start", async (req) => {
    const BodySchema = z
      .object({
        origin: z.string().optional(),
        mcpUrl: z.string().optional(),
      })
      .default({});
    const body = BodySchema.parse(req.body ?? {});
    const peerAddr = String(req.socket?.remoteAddress || "").toLowerCase();
    const plainPeer = peerAddr.startsWith("::ffff:") ? peerAddr.slice(7) : peerAddr;
    const isLoopback = plainPeer === "::1" || plainPeer === "127.0.0.1" || plainPeer.startsWith("127.");
    const trustForwarded = store.config.trustProxy || isLoopback;
    const proto = String(
      (trustForwarded ? req.headers["x-forwarded-proto"] : undefined) || req.protocol || "http"
    )
      .split(",")[0]
      .trim();
    const host = String(
      (trustForwarded ? req.headers["x-forwarded-host"] : undefined) ||
        req.headers.host ||
        `127.0.0.1:${store.config.port}`
    )
      .split(",")[0]
      .trim();
    const fallbackOrigin = `${proto}://${host}`;
    let origin = fallbackOrigin;
    if (body.origin?.trim()) {
      const candidate = body.origin.trim().replace(/\/+$/, "");
      // 僅允許與當前請求同源，或在 ALLOWED_ORIGINS 白名單內之 origin，避免任意重導向
      if (
        candidate === fallbackOrigin ||
        candidate === store.config.publicBaseUrl ||
        store.config.allowedOrigins.includes(candidate)
      ) {
        origin = candidate;
      }
    }
    return renoiseAuth.beginAuthorization(origin, body.mcpUrl);
  });

  app.get<{
    Querystring: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    };
  }>("/api/renoise/oauth/callback", async (req, reply) => {
    try {
      await renoiseAuth.handleCallback({
        code: req.query.code,
        state: req.query.state,
        error: req.query.error,
        errorDescription: req.query.error_description,
      });
      return reply.redirect("/?renoiseAuth=ok");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.redirect(`/?renoiseAuth=error&msg=${encodeURIComponent(msg)}`);
    }
  });

  app.post("/api/renoise/disconnect", async () => {
    await renoiseAuth.disconnect();
    return { ok: true };
  });

  app.get("/api/renoise/tools", async () => {
    const tools = await renoiseClient.listTools();
    return { tools };
  });

  app.get<{ Querystring: { models?: string } }>("/api/renoise/models", async (req) => {
    const filter = req.query.models
      ? req.query.models
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const models = await renoiseClient.listModels(filter);
    return { models };
  });

  app.get<{
    Querystring: { query?: string; kind?: "video" | "image" | "audio"; limit?: string };
  }>("/api/renoise/media", async (req) => {
    const limit = req.query.limit ? Number.parseInt(req.query.limit, 10) : 12;
    return renoiseClient.searchMedia({
      query: req.query.query || undefined,
      kind: req.query.kind || undefined,
      limit: Number.isFinite(limit) ? Math.min(20, Math.max(1, limit)) : 12,
    });
  });

  // === 2. 專案 CRUD 與狀態總覽 ===
  app.get("/api/projects", async () => {
    const projects = await store.listProjects();
    return { projects };
  });

  app.post("/api/projects", async (req, reply) => {
    const BodySchema = z.object({
      name: z.string().min(1, "專案名稱不可為空"),
      projectId: z.string().optional(),
      description: z.string().optional(),
      settings: ProjectSettingsPatchSchema.optional(),
    });
    const body = BodySchema.parse(req.body);
    const created = await store.createProject(body);
    return reply.code(201).send(created);
  });

  // === 2.5 集數／子畫布 CRUD（同一專案共用資產與設定，分開各集獨立畫布）===
  app.get<{ Params: { id: string } }>("/api/projects/:id/episodes", async (req) => {
    const episodes = await store.listEpisodes(req.params.id);
    return { episodes };
  });

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/episodes",
    async (req, reply) => {
      const BodySchema = z.object({
        name: z.string().min(1, "集數／子集名稱不可為空"),
        description: z.string().optional(),
        copyAssetNodes: z.boolean().optional(),
      });
      const body = BodySchema.parse(req.body);
      const created = await store.createEpisode(req.params.id, body);
      return reply.code(201).send(created);
    }
  );

  app.patch<{ Params: { id: string; episodeId: string } }>(
    "/api/projects/:id/episodes/:episodeId",
    async (req) => {
      const BodySchema = z.object({
        name: z.string().min(1, "集數／子集名稱不可為空"),
      });
      const body = BodySchema.parse(req.body);
      return store.renameEpisode(req.params.id, req.params.episodeId, body.name);
    }
  );

  app.delete<{ Params: { id: string; episodeId: string } }>(
    "/api/projects/:id/episodes/:episodeId",
    async (req) => {
      return store.deleteEpisode(req.params.id, req.params.episodeId);
    }
  );

  app.get<{ Params: { id: string }; Querystring: { episodeId?: string } }>(
    "/api/projects/:id/state",
    async (req) => {
      const projectId = req.params.id;
      const episodeId = store.normalizeEpisodeId(req.query.episodeId);
      const [project, episodes, canvas, manifest, jobs, analyses, activeStyle] = await Promise.all([
        store.getProjectMeta(projectId),
        store.listEpisodes(projectId),
        store.getCanvas(projectId, episodeId),
        store.getManifest(projectId),
        store.listJobs(projectId),
        store.listAnalyses(projectId),
        store.resolveProjectStyleContext(projectId),
      ]);
      const rawPending = jobs.filter((j) => j.status === "AWAITING_APPROVAL");
      const pendingApprovals = await enrichJobsWithContinuity(
        { store, ideaStore },
        projectId,
        rawPending,
        { episodeId, canvas }
      );
      return {
        project,
        episodes,
        episodeId,
        revision: canvas.revision,
        nodeCount: canvas.nodes.length,
        edgeCount: canvas.edges.length,
        pendingApprovals,
        activeJobs: jobs.filter((j) =>
          ["QUEUED", "RUNNING", "DOWNLOADING"].includes(j.status)
        ),
        recentJobs: jobs.slice(0, 20),
        analyses,
        manifest,
        activeStyle,
      };
    }
  );

  app.patch<{ Params: { id: string } }>("/api/projects/:id/settings", async (req) => {
    const BodySchema = ProjectSettingsPatchSchema.extend({
      name: z.string().min(1).optional(),
    });
    const body = BodySchema.parse(req.body);
    const project = await store.updateProjectSettings(req.params.id, body);
    return { project };
  });

  // === 3. 無限畫布讀寫（強制 expectedRevision 樂觀鎖 ＋ 支援 ?episodeId= 多集數子畫布）===
  app.get<{
    Params: { id: string };
    Querystring: { summaryOnly?: string; episodeId?: string };
  }>("/api/projects/:id/canvas", async (req) => {
    const episodeId = store.normalizeEpisodeId(req.query.episodeId);
    const canvas = await store.getCanvas(req.params.id, episodeId);
    if (req.query.summaryOnly === "true") {
      return {
        ...canvas,
        nodes: canvas.nodes.map((n) =>
          n.type === "prompt"
            ? {
                ...n,
                data: {
                  ...n.data,
                  content:
                    n.data.content.length > 240
                      ? `${n.data.content.slice(0, 240)}...(已截斷)`
                      : n.data.content,
                  history: [],
                },
              }
            : n
        ),
      };
    }
    return canvas;
  });

  app.patch<{ Params: { id: string }; Querystring: { episodeId?: string } }>(
    "/api/projects/:id/canvas",
    async (req) => {
      const patch = PatchCanvasRequestSchema.parse(req.body);
      return store.patchCanvas(
        req.params.id,
        patch,
        req.query.episodeId ?? patch.episodeId
      );
    }
  );

  // 零扣費：依提示詞時間段自動拆解／重建 06·CAM 運鏡基準卡並連入指定 PromptNode
  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/canvas/auto-camera-cards",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().max(128).optional(),
        promptNodeId: z.string().min(1).max(256),
        replaceExisting: z.boolean().default(true),
        updatedBy: z.string().max(128).optional(),
      });
      const body = BodySchema.parse(req.body ?? {});
      const episodeId = store.normalizeEpisodeId(body.episodeId);
      const [canvas, styleLib] = await Promise.all([
        store.getCanvas(req.params.id, episodeId),
        store.loadStyleLibrary().catch(() => null),
      ]);
      if (canvas.revision !== body.expectedRevision) {
        throw new StudioError(
          "REVISION_CONFLICT",
          `畫布版本已變更（目前為 #${canvas.revision}，請求為 #${body.expectedRevision}），請先重新整理後再拆解運鏡卡。`,
          409,
          { currentRevision: canvas.revision, expectedRevision: body.expectedRevision }
        );
      }
      const targetPrompt = canvas.nodes.find(
        (n): n is Extract<(typeof canvas.nodes)[number], { type: "prompt" }> =>
          n.id === body.promptNodeId && n.type === "prompt"
      );
      if (!targetPrompt) {
        throw new StudioError(
          "NOT_FOUND",
          `找不到提示詞節點：${body.promptNodeId}`,
          404
        );
      }

      const linked = findLinkedCameraCardsForPrompt(canvas, targetPrompt.id);
      const generated = buildCameraNodesForPrompt(targetPrompt, styleLib, {
        idSuffix: randomUUID().slice(0, 8),
      });
      if (generated.nodes.length === 0) {
        throw new StudioError(
          "VALIDATION_ERROR",
          "此提示詞節點尚無內容，無法拆解運鏡基準卡。",
          400
        );
      }

      const patched = await store.patchCanvas(
        req.params.id,
        {
          expectedRevision: body.expectedRevision,
          episodeId,
          updatedBy: body.updatedBy || "auto-camera-cards",
          deleteNodeIds: body.replaceExisting ? linked.cameraNodeIds : undefined,
          deleteEdgeIds: body.replaceExisting ? linked.cameraEdgeIds : undefined,
          upsertNodes: generated.nodes,
          upsertEdges: generated.edges,
        },
        episodeId
      );

      return {
        canvas: patched.canvas,
        revision: patched.canvas.revision,
        createdNodeIds: generated.nodes.map((n) => n.id),
        createdEdgeIds: generated.edges.map((e) => e.id),
        matchedCount: generated.matchedCount,
        segmentCount: generated.segmentCount,
      };
    }
  );

  // 零扣費：還原提示詞節點至指定歷史版本（自動備份當前版，並可同步還原連入的 06·CAM 運鏡卡）
  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/canvas/restore-prompt-version",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().max(128).optional(),
        promptNodeId: z.string().min(1).max(256),
        targetVersion: z.number().int().min(1),
        restoreCameraCards: z.boolean().default(true),
        updatedBy: z.string().max(128).optional(),
      });
      const body = BodySchema.parse(req.body ?? {});
      const episodeId = store.normalizeEpisodeId(body.episodeId);
      const restored = await store.restorePromptVersion(req.params.id, {
        expectedRevision: body.expectedRevision,
        episodeId,
        promptNodeId: body.promptNodeId,
        targetVersion: body.targetVersion,
        restoreCameraCards: body.restoreCameraCards,
        updatedBy: body.updatedBy || "web-ui",
      });
      return {
        canvas: restored.canvas,
        revision: restored.canvas.revision,
        restoredVersion: restored.restoredVersion,
        backupVersion: restored.backupVersion,
        restoredCameraNodeIds: restored.restoredCameraNodeIds,
      };
    }
  );

  // === 4. 素材上傳、本機白名單匯入與 Renoise 對照表匯入 ===
  app.post<{ Params: { id: string } }>("/api/projects/:id/assets/upload", async (req) => {
    const projectId = req.params.id;
    const data = await req.file();
    if (!data) {
      throw new StudioError("VALIDATION_ERROR", "未收到上傳檔案", 400);
    }
    const buf = await data.toBuffer();
    const roleVal = getMultipartField(data.fields, "assetRole");
    const assetRole = roleVal ? AssetRoleSchema.parse(roleVal) : "other";
    const addToCanvas = getMultipartField(data.fields, "addToCanvas") !== "false";
    const expectedRevRaw = getMultipartField(data.fields, "expectedRevision");
    const expectedRevision = expectedRevRaw
      ? Number.parseInt(expectedRevRaw, 10)
      : undefined;

    return store.registerAsset({
      projectId,
      fileBuffer: buf,
      originalFileName: data.filename,
      label: getMultipartField(data.fields, "label"),
      assetRole,
      assetCode: getMultipartField(data.fields, "assetCode"),
      renoiseMaterialId: getMultipartField(data.fields, "renoiseMaterialId"),
      addToCanvas,
      episodeId: getMultipartField(data.fields, "episodeId"),
      expectedRevision,
      updatedBy: "web-upload",
    });
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/assets/import-path", async (req) => {
    const BodySchema = z.object({
      sourcePath: z.string().min(1),
      label: z.string().optional(),
      assetRole: AssetRoleSchema.optional(),
      assetCode: z.string().optional(),
      renoiseMaterialId: z.string().optional(),
      addToCanvas: z.boolean().default(true),
      episodeId: z.string().optional(),
      expectedRevision: z.number().int().min(1).optional(),
      updatedBy: z.string().optional(),
    });
    const body = BodySchema.parse(req.body);
    return store.registerAsset({
      projectId: req.params.id,
      sourcePath: body.sourcePath,
      originalFileName: path.basename(body.sourcePath),
      label: body.label,
      assetRole: body.assetRole,
      assetCode: body.assetCode,
      renoiseMaterialId: body.renoiseMaterialId,
      addToCanvas: body.addToCanvas,
      episodeId: body.episodeId,
      expectedRevision: body.expectedRevision,
      updatedBy: body.updatedBy || "import-path",
    });
  });

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/assets/import-renoise-map",
    async (req) => {
      const BodySchema = z.object({
        materialMap: z.record(z.string(), z.unknown()),
        addToCanvas: z.boolean().default(true),
        episodeId: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      return store.importRenoiseMaterialMap(req.params.id, body.materialMap, {
        addToCanvas: body.addToCanvas,
        episodeId: body.episodeId,
        updatedBy: "web-renoise-import",
      });
    }
  );

  // === 5. 復刻工作室（上傳 / 連結 / 本機路徑拉片拆解 → 轉畫布）===
  app.get<{ Params: { id: string } }>("/api/projects/:id/replication", async (req) => {
    const analyses = await store.listAnalyses(req.params.id);
    return { analyses };
  });

  app.get<{ Params: { id: string; analysisId: string } }>(
    "/api/projects/:id/replication/:analysisId",
    async (req) => {
      return store.getAnalysis(req.params.id, req.params.analysisId);
    }
  );

  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/replication/analyze",
    async (req) => {
      const projectId = req.params.id;
      if (req.isMultipart()) {
        const file = await req.file();
        if (!file) {
          throw new StudioError("VALIDATION_ERROR", "未收到上傳影片檔", 400);
        }
        const buf = await file.toBuffer();
        const thRaw = getMultipartField(file.fields, "sceneThreshold");
        const minRaw = getMultipartField(file.fields, "minShotDurationSec");
        const maxRaw = getMultipartField(file.fields, "maxShots");
        const parsed = AnalyzeVideoRequestSchema.parse({
          sceneThreshold: thRaw ? Number(thRaw) : undefined,
          minShotDurationSec: minRaw ? Number(minRaw) : undefined,
          maxShots: maxRaw ? Number(maxRaw) : undefined,
        });
        return replication.analyzeVideo(projectId, {
          ...parsed,
          uploadedBuffer: buf,
          uploadedFileName: file.filename,
        });
      }

      const body = AnalyzeVideoRequestSchema.parse(req.body);
      return replication.analyzeVideo(projectId, body);
    }
  );

  app.post<{ Params: { id: string; analysisId: string } }>(
    "/api/projects/:id/replication/:analysisId/to-canvas",
    async (req) => {
      const body = BuildCanvasFromAnalysisRequestSchema.parse(req.body);
      return replication.buildCanvasFromAnalysis(
        req.params.id,
        req.params.analysisId,
        body
      );
    }
  );

  // === 6. 執行、估價、扣費審核佇列與母帶歸檔 ===
  app.post<{ Params: { id: string; nodeId: string }; Querystring: { episodeId?: string } }>(
    "/api/projects/:id/nodes/:nodeId/quote",
    async (req) => {
      return jobRunner.quoteNode(req.params.id, req.params.nodeId, req.query.episodeId);
    }
  );

  app.post<{ Params: { id: string; nodeId: string }; Querystring: { episodeId?: string } }>(
    "/api/projects/:id/nodes/:nodeId/run",
    async (req, reply) => {
      const BodySchema = z
        .object({
          episodeId: z.string().optional(),
          dryRun: z.boolean().optional(),
          requestedBy: z.string().optional(),
          autoApproveFromUi: z.boolean().optional(),
          note: z.string().optional(),
        })
        .default({});
      const body = BodySchema.parse(req.body ?? {});
      const res = await jobRunner.submitNodeRun(req.params.id, req.params.nodeId, {
        requestedBy: body.requestedBy || (body.autoApproveFromUi ? "web-ui" : "external-api"),
        episodeId: body.episodeId ?? req.query.episodeId,
        dryRun: body.dryRun,
        autoApproveFromUi: body.autoApproveFromUi ?? false,
        note: body.note,
      });
      if (res.approvalRequired) {
        const enrichedJob = res.job
          ? {
              ...res.job,
              continuityContext: await resolveJobContinuityContext(
                { store, ideaStore },
                req.params.id,
                res.job
              ),
            }
          : res.job;
        return reply.code(202).send({
          code: "APPROVAL_REQUIRED",
          approvalRequired: true,
          job: enrichedJob,
          quote: res.quote,
          approvalUrl: `/?project=${encodeURIComponent(req.params.id)}&approveJob=${encodeURIComponent(
            res.job?.jobId || ""
          )}`,
        });
      }
      return res;
    }
  );

  app.get<{ Params: { id: string } }>("/api/projects/:id/jobs", async (req) => {
    const jobs = await store.listJobs(req.params.id);
    return { jobs };
  });

  app.get<{ Params: { id: string; jobId: string } }>(
    "/api/projects/:id/jobs/:jobId",
    async (req) => {
      const job = await store.getJob(req.params.id, req.params.jobId);
      if (job.status === "AWAITING_APPROVAL") {
        const continuityContext = await resolveJobContinuityContext(
          { store, ideaStore },
          req.params.id,
          job
        );
        return { ...job, continuityContext };
      }
      return job;
    }
  );

  app.post<{ Params: { id: string; jobId: string } }>(
    "/api/projects/:id/jobs/:jobId/approve",
    async (req) => {
      const job = await jobRunner.approveJob(req.params.id, req.params.jobId, "web-ui");
      return { job };
    }
  );

  app.post<{ Params: { id: string; jobId: string } }>(
    "/api/projects/:id/jobs/:jobId/reject",
    async (req) => {
      const BodySchema = z.object({ reason: z.string().optional() }).default({});
      const body = BodySchema.parse(req.body ?? {});
      const job = await jobRunner.rejectJob(req.params.id, req.params.jobId, body.reason);
      return { job };
    }
  );

  /**
   * 成品歸檔：將選定的 take 成品一鍵晉升至 `04_成品母帶/`，便於同步回本機冷資產庫
   */
  app.post<{ Params: { id: string } }>("/api/projects/:id/promote-master", async (req) => {
    const BodySchema = z.object({
      nodeId: z.string().min(1),
      takeId: z.string().min(1),
      episodeId: z.string().optional(),
      masterFileName: z.string().optional(),
    });
    const body = BodySchema.parse(req.body);
    const ep = body.episodeId
      ? store.normalizeEpisodeId(body.episodeId)
      : await store.findEpisodeForNode(req.params.id, body.nodeId);
    const canvas = await store.getCanvas(req.params.id, ep);
    const node = canvas.nodes.find((n) => n.id === body.nodeId && n.type === "result");
    if (!node || node.type !== "result") {
      throw new StudioError("NOT_FOUND", `找不到版本櫃節點：${body.nodeId}`, 404);
    }
    const take = node.data.takes.find((t) => t.takeId === body.takeId);
    if (!take) {
      throw new StudioError("NOT_FOUND", `找不到版本：${body.takeId}`, 404);
    }
    const paths = store.getProjectPaths(req.params.id);
    await fsp.mkdir(paths.mastersDir, { recursive: true });
    const ext = path.extname(take.filePath) || ".mp4";
    const safeName = (body.masterFileName || `${body.nodeId}_${body.takeId}${ext}`).replace(
      /[^a-zA-Z0-9\u4e00-\u9fff._-]+/g,
      "_"
    );
    const targetPath = path.join(paths.mastersDir, safeName);
    await fsp.copyFile(take.filePath, targetPath);
    return {
      promoted: true,
      masterPath: targetPath,
      httpUrl: store.buildMediaUrl(
        req.params.id,
        path.relative(paths.root, targetPath).split(path.sep).join("/")
      ),
    };
  });

  // === 6.5 跨集數成片管線流（零流量靜態 poster 列表，供掌上審片室與桌機總覽）===
  app.get<{
    Params: { id: string };
    Querystring: { episodeId?: string };
  }>("/api/projects/:id/takes", async (req) => {
    const projectId = req.params.id;
    const episodes = await store.listEpisodes(projectId);
    const filterEp = req.query.episodeId;
    const targetEpisodes =
      filterEp && filterEp !== "all"
        ? episodes.filter((e) => e.episodeId === filterEp)
        : episodes;

    const items: Array<{
      projectId: string;
      episodeId: string;
      episodeName: string;
      nodeId: string;
      nodeLabel: string;
      selected: boolean;
      originMeta?: unknown;
      take: unknown;
    }> = [];

    for (const ep of targetEpisodes) {
      const canvas = await store.getCanvas(projectId, ep.episodeId).catch(() => null);
      if (!canvas) continue;
      for (const node of canvas.nodes) {
        if (node.type !== "result") continue;
        for (const take of node.data.takes) {
          items.push({
            projectId,
            episodeId: ep.episodeId,
            episodeName: ep.name,
            nodeId: node.id,
            nodeLabel: node.data.label,
            selected: node.data.selectedTakeId === take.takeId,
            originMeta: node.data.originMeta,
            take,
          });
        }
      }
    }

    items.sort((a, b) => {
      const ta = (a.take as { createdAt?: string }).createdAt || "";
      const tb = (b.take as { createdAt?: string }).createdAt || "";
      return tb.localeCompare(ta);
    });
    return { takes: items, total: items.length };
  });

  // === 6.6 Telegram 零 LLM 深層連結測試推播 ===
  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/notifications/test",
    async (req) => {
      if (!telegramNotifier) {
        return { sent: false, skippedReason: "Telegram 通知模組未啟用" };
      }
      return telegramNotifier.sendTestNotification(req.params.id);
    }
  );

  // === 7. 媒體串流（支援 HTTP Range，供瀏覽器拖拉播片與遠端 Agent 下載）===
  app.get<{ Params: { id: string; "*": string } }>(
    "/api/projects/:id/media/*",
    async (req, reply) => {
      const rel = decodeURIComponent(req.params["*"] || "");
      const absPath = store.resolveProjectMediaPath(req.params.id, rel);
      let stat: fs.Stats;
      try {
        stat = await fsp.stat(absPath);
        if (!stat.isFile()) throw new Error("not a file");
      } catch {
        throw new StudioError("NOT_FOUND", `找不到媒體檔案：${rel}`, 404);
      }

      const contentType = guessContentType(absPath);
      const rangeHeader = req.headers.range;
      reply.header("Accept-Ranges", "bytes");
      reply.header("Content-Type", contentType);
      reply.header("Cache-Control", "no-cache");

      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Number.parseInt(match[1], 10);
          const end = match[2] ? Number.parseInt(match[2], 10) : stat.size - 1;
          const clampedEnd = Math.min(end, stat.size - 1);
          if (start >= stat.size || start > clampedEnd) {
            return reply.code(416).header("Content-Range", `bytes */${stat.size}`).send();
          }
          reply.code(206);
          reply.header("Content-Range", `bytes ${start}-${clampedEnd}/${stat.size}`);
          reply.header("Content-Length", clampedEnd - start + 1);
          return reply.send(fs.createReadStream(absPath, { start, end: clampedEnd }));
        }
      }

      reply.header("Content-Length", stat.size);
      return reply.send(fs.createReadStream(absPath));
    }
  );

  // === 8. SSE 即時同步事件流（Hermes / AGY 改畫布，瀏覽器秒級無刷新更新）===
  app.get<{ Params: { id: string } }>("/api/projects/:id/events", async (req, reply) => {
    const projectId = req.params.id;
    await store.getProjectMeta(projectId);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const writeEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent("connected", {
      type: "connected",
      projectId,
      timestamp: new Date().toISOString(),
    });

    const unsubscribe = eventBus.subscribe(projectId, (ev) => {
      writeEvent(ev.type, ev);
    });

    const heartbeat = setInterval(() => {
      res.write(": keepalive\n\n");
    }, 20_000);

    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });
}
