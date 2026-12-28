import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  ActiveStyleProfile,
  ActiveStyleProfileSchema,
  CanvasEdge,
  CanvasNode,
  CanvasState,
  CanvasStateSchema,
  DEFAULT_EPISODE_ID,
  EpisodeMeta,
  EpisodeMetaSchema,
  FOUR_TIER_DIRS,
  FilmLookPreset,
  FilmLookPresetSchema,
  JobRecord,
  JobRecordSchema,
  Manifest,
  ManifestOutputEntry,
  ManifestSchema,
  PatchCanvasRequest,
  PresetsFile,
  PresetsFileSchema,
  ProjectMeta,
  ProjectMetaSchema,
  ProjectSettings,
  ProjectSettingsSchema,
  PromptHistoryCameraSnap,
  ResolvedProjectStyleContext,
  StudioError,
  StyleLibraryFile,
  StyleLibraryFileSchema,
  AssetRecord,
  AssetRole,
  VideoAnalysis,
  VideoAnalysisSchema,
} from "@studio/shared";
import type { AppConfig } from "../config.js";
import type { StudioEventBus } from "./eventBus.js";

/**
 * 原子寫入 JSON（寫暫存檔再 rename），避免併發或異常中斷造成 JSON 損毀
 */
export async function writeJsonAtomic(
  filePath: string,
  data: unknown
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  const payload = JSON.stringify(data, null, 2) + "\n";
  await fs.writeFile(tmpPath, payload, "utf8");
  await fs.rename(tmpPath, filePath);
}

export async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw) as T;
}

export function sanitizeId(raw: string, prefix: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (cleaned) return cleaned;
  return `${prefix}_${randomUUID().slice(0, 8)}`;
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

/**
 * 純檔案落地儲存引擎（零資料庫、四層標準目錄對齊、Per-Project Mutex + 樂觀鎖）
 */
export class ProjectStore {
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    public readonly config: AppConfig,
    private readonly eventBus: StudioEventBus
  ) {}

  async init(): Promise<void> {
    await fs.mkdir(this.config.dataDir, { recursive: true });
  }

  /**
   * 每個專案專屬非同步鎖，確保同一時間只有單一寫入交易操作該專案的 JSON 檔案
   */
  async withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(projectId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.locks.set(projectId, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(projectId) === chained) {
        this.locks.delete(projectId);
      }
    }
  }

  getProjectDir(projectId: string): string {
    const safe = this.assertSafeResourceId(projectId, "projectId");
    return path.join(this.config.dataDir, safe);
  }

  getProjectPaths(projectId: string) {
    const root = this.getProjectDir(projectId);
    const skillsDir = path.join(root, FOUR_TIER_DIRS.skills);
    const assetsDir = path.join(root, FOUR_TIER_DIRS.assets);
    const scriptsDir = path.join(root, FOUR_TIER_DIRS.scripts);
    const mastersDir = path.join(root, FOUR_TIER_DIRS.masters);
    const cacheDir = path.join(root, FOUR_TIER_DIRS.cache);
    const analysisRoot = path.join(cacheDir, "analysis");
    const outputsRoot = path.join(cacheDir, "outputs");
    const jobsRoot = path.join(cacheDir, "jobs");
    const episodesRoot = path.join(cacheDir, "episodes");
    return {
      root,
      skillsDir,
      assetsDir,
      scriptsDir,
      mastersDir,
      cacheDir,
      analysisRoot,
      outputsRoot,
      jobsRoot,
      episodesRoot,
      projectFile: path.join(root, "project.json"),
      canvasFile: path.join(root, "canvas.json"),
      manifestFile: path.join(root, "manifest.json"),
    };
  }

  normalizeEpisodeId(episodeId?: string | null): string {
    const raw = (episodeId || "").trim();
    if (!raw || raw === DEFAULT_EPISODE_ID) return DEFAULT_EPISODE_ID;
    return this.assertSafeResourceId(raw, "episodeId");
  }

  getCanvasFilePath(projectId: string, episodeId?: string | null): string {
    const ep = this.normalizeEpisodeId(episodeId);
    const paths = this.getProjectPaths(projectId);
    if (ep === DEFAULT_EPISODE_ID) {
      return paths.canvasFile;
    }
    return path.join(paths.episodesRoot, ep, "canvas.json");
  }

  buildMediaUrl(projectId: string, relativePath: string): string {
    const encoded = toPosixPath(relativePath)
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    return `/api/projects/${encodeURIComponent(projectId)}/media/${encoded}`;
  }

  async loadPresets(): Promise<PresetsFile> {
    try {
      const raw = await readJsonFile<unknown>(this.config.presetsPath);
      return PresetsFileSchema.parse(raw);
    } catch (err) {
      throw new StudioError(
        "INTERNAL_ERROR",
        `無法讀取外部模型設定檔 ${this.config.presetsPath}: ${(err as Error).message}`,
        500
      );
    }
  }

  async loadStyleLibrary(): Promise<StyleLibraryFile> {
    try {
      const raw = await readJsonFile<unknown>(this.config.stylesPath);
      return StyleLibraryFileSchema.parse(raw);
    } catch (err) {
      throw new StudioError(
        "INTERNAL_ERROR",
        `無法讀取電影風格與鏡頭預設庫 ${this.config.stylesPath}: ${(err as Error).message}`,
        500
      );
    }
  }

  async resolveProjectStyleContext(projectId: string): Promise<ResolvedProjectStyleContext> {
    const [meta, lib] = await Promise.all([
      this.getProjectMeta(projectId),
      this.loadStyleLibrary(),
    ]);
    const profile = ActiveStyleProfileSchema.parse(meta.settings.styleProfile ?? {});
    const customFilmLooks = (meta.settings.customFilmLooks ?? []).map((item) =>
      FilmLookPresetSchema.parse({ ...item, isCustom: true })
    );
    const allLooks = [...lib.filmLooks, ...customFilmLooks];
    const activeFilmLook = profile.filmLookId
      ? allLooks.find((l) => l.id === profile.filmLookId) ?? null
      : null;
    const camMap = new Map(lib.cameraStyles.map((c) => [c.id, c]));
    const activeCameraStyles = profile.cameraStyleIds
      .map((id) => camMap.get(id))
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
    return {
      profile,
      activeFilmLook,
      activeCameraStyles,
      customFilmLooks,
    };
  }

  async updateProjectStyleProfile(
    projectId: string,
    patch: Partial<ActiveStyleProfile>
  ): Promise<ResolvedProjectStyleContext> {
    await this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const cur = ActiveStyleProfileSchema.parse(meta.settings.styleProfile ?? {});
      const dedupCams = Array.isArray(patch.cameraStyleIds)
        ? Array.from(new Set(patch.cameraStyleIds.map((s) => s.trim()).filter(Boolean))).slice(0, 5)
        : cur.cameraStyleIds;
      const nextProfile = ActiveStyleProfileSchema.parse({
        filmLookId:
          patch.filmLookId !== undefined
            ? patch.filmLookId
              ? String(patch.filmLookId).trim()
              : null
            : cur.filmLookId,
        cameraStyleIds: dedupCams,
        customDirectorNote:
          patch.customDirectorNote !== undefined
            ? String(patch.customDirectorNote).slice(0, 800)
            : cur.customDirectorNote,
        updatedAt: new Date().toISOString(),
      });
      const updated: ProjectMeta = {
        ...meta,
        updatedAt: new Date().toISOString(),
        settings: ProjectSettingsSchema.parse({
          ...meta.settings,
          styleProfile: nextProfile,
        }),
      };
      await writeJsonAtomic(this.getProjectPaths(projectId).projectFile, updated);
      this.eventBus.publish(projectId, "project.updated", {
        styleUpdated: true,
        filmLookId: nextProfile.filmLookId,
        cameraStyleIds: nextProfile.cameraStyleIds,
      });
    });
    return this.resolveProjectStyleContext(projectId);
  }

  async upsertCustomFilmLook(
    projectId: string,
    input: Partial<FilmLookPreset> & { name: string }
  ): Promise<{ look: FilmLookPreset; context: ResolvedProjectStyleContext }> {
    let savedLook!: FilmLookPreset;
    await this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const id =
        input.id && input.id.trim()
          ? sanitizeId(input.id, "custom_look")
          : `custom_${sanitizeId(input.name, "look")}_${randomUUID().slice(0, 4)}`;
      savedLook = FilmLookPresetSchema.parse({
        ...input,
        id,
        category: "custom",
        isCustom: true,
        colorPalette: {
          primary65: input.colorPalette?.primary65 || "深黑與低飽和暗灰 65%",
          secondary25: input.colorPalette?.secondary25 || "中性石墨與實景材質 25%",
          baseAccent10: input.colorPalette?.baseAccent10 || "關鍵點綴光 10%",
          hexSwatches:
            input.colorPalette?.hexSwatches && input.colorPalette.hexSwatches.length > 0
              ? input.colorPalette.hexSwatches
              : ["#141418", "#3A3A42", "#E2BE5B"],
        },
        createdAt: input.createdAt || new Date().toISOString(),
      });

      const existing = meta.settings.customFilmLooks ?? [];
      const nextCustom = [
        ...existing.filter((x) => x.id !== savedLook.id),
        savedLook,
      ];
      const curProfile = ActiveStyleProfileSchema.parse(meta.settings.styleProfile ?? {});
      const updated: ProjectMeta = {
        ...meta,
        updatedAt: new Date().toISOString(),
        settings: ProjectSettingsSchema.parse({
          ...meta.settings,
          customFilmLooks: nextCustom,
          styleProfile: {
            ...curProfile,
            filmLookId: savedLook.id,
            updatedAt: new Date().toISOString(),
          },
        }),
      };
      await writeJsonAtomic(this.getProjectPaths(projectId).projectFile, updated);
      this.eventBus.publish(projectId, "project.updated", {
        styleUpdated: true,
        customFilmLookId: savedLook.id,
      });
    });
    const context = await this.resolveProjectStyleContext(projectId);
    return { look: savedLook, context };
  }

  async deleteCustomFilmLook(
    projectId: string,
    lookId: string
  ): Promise<ResolvedProjectStyleContext> {
    await this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const existing = meta.settings.customFilmLooks ?? [];
      const nextCustom = existing.filter((x) => x.id !== lookId);
      const curProfile = ActiveStyleProfileSchema.parse(meta.settings.styleProfile ?? {});
      const nextProfile =
        curProfile.filmLookId === lookId
          ? { ...curProfile, filmLookId: null, updatedAt: new Date().toISOString() }
          : curProfile;
      const updated: ProjectMeta = {
        ...meta,
        updatedAt: new Date().toISOString(),
        settings: ProjectSettingsSchema.parse({
          ...meta.settings,
          customFilmLooks: nextCustom,
          styleProfile: nextProfile,
        }),
      };
      await writeJsonAtomic(this.getProjectPaths(projectId).projectFile, updated);
      this.eventBus.publish(projectId, "project.updated", {
        styleUpdated: true,
        deletedCustomLookId: lookId,
      });
    });
    return this.resolveProjectStyleContext(projectId);
  }

  async addActiveStyleToCanvas(
    projectId: string,
    expectedRevision: number,
    episodeId?: string,
    updatedBy = "web-style"
  ): Promise<{ canvas: CanvasState; createdNodeIds: string[] }> {
    const ctx = await this.resolveProjectStyleContext(projectId);
    if (!ctx.activeFilmLook && ctx.activeCameraStyles.length === 0 && !ctx.profile.customDirectorNote.trim()) {
      throw new StudioError("VALIDATION_ERROR", "目前尚未選取任何電影風格或鏡頭語言，請先於風格庫點選。", 400);
    }

    const ep = this.normalizeEpisodeId(episodeId);
    const curCanvas = await this.getCanvas(projectId, ep);
    const maxY = curCanvas.nodes.reduce((m, n) => Math.max(m, n.position.y), 40);
    const baseY = curCanvas.nodes.length > 0 ? maxY + 280 : 100;
    const upsertNodes: CanvasNode[] = [];
    const createdNodeIds: string[] = [];

    // 若自訂風格帶有專案本地媒體圖檔，額外建立 01·AST (style) 參考圖節點
    const look = ctx.activeFilmLook;
    if (look && look.previewUrl.includes(`/api/projects/${encodeURIComponent(projectId)}/media/`)) {
      const relPart = decodeURIComponent(
        look.previewUrl.split(`/api/projects/${encodeURIComponent(projectId)}/media/`)[1] || ""
      );
      if (relPart) {
        const absPath = this.resolveProjectMediaPath(projectId, relPart);
        const assetNodeId = `node_style_ast_${randomUUID().slice(0, 6)}`;
        upsertNodes.push({
          id: assetNodeId,
          type: "asset",
          position: { x: 100, y: baseY },
          data: {
            label: `風格參考圖｜${look.name}`,
            assetRole: "style",
            assetCode: "STY",
            mediaType: "image",
            filePath: absPath,
            httpUrl: look.previewUrl,
          },
        });
        createdNodeIds.push(assetNodeId);
      }
    }

    // 建立 02·PRM 風格與鏡頭鎖定基準卡（供直接連線或參照）
    const lines: string[] = [];
    if (look) {
      const mediumTag =
        look.mediumType === "anime_2d"
          ? "2D 動漫"
          : look.mediumType === "stylized_3d"
          ? "3D 風格化動畫"
          : "實拍電影";
      lines.push(`【電影視覺風格｜${mediumTag}】${look.name}（${look.filmStock}）`);
      if (look.lightingDirection) lines.push(`光影：${look.lightingDirection}`);
      lines.push(
        `母色卡：${look.colorPalette.primary65} / ${look.colorPalette.secondary25} / ${look.colorPalette.baseAccent10}`
      );
      if (look.directorPromptBlock) lines.push(`影調描述：${look.directorPromptBlock}`);
      if (look.avoidRules) lines.push(`避坑：${look.avoidRules}`);
    }
    if (ctx.activeCameraStyles.length > 0) {
      lines.push(
        `【優先鏡頭運鏡】\n${ctx.activeCameraStyles
          .map(
            (c) =>
              `- ${c.name}（${c.focalLengthHint}${c.shotSizeHint ? `｜${c.shotSizeHint}` : ""}${c.feelingEffect ? `｜體感：${c.feelingEffect}` : ""}）：${c.physicalMovePrompt}`
          )
          .join("\n")}`
      );
    }
    if (ctx.profile.customDirectorNote.trim()) {
      lines.push(`【導演補充規則】${ctx.profile.customDirectorNote.trim()}`);
    }

    const promptNodeId = `node_style_prm_${randomUUID().slice(0, 6)}`;
    const content = lines.join("\n");
    upsertNodes.push({
      id: promptNodeId,
      type: "prompt",
      position: { x: upsertNodes.length > 0 ? 410 : 120, y: baseY },
      data: {
        label: look ? `風格基準｜${look.name}` : "鏡頭語言基準",
        content,
        sourceTag: "風格鎖定基準",
        history: [
          {
            version: 1,
            savedAt: new Date().toISOString(),
            author: updatedBy,
            content,
          },
        ],
      },
    });
    createdNodeIds.push(promptNodeId);

    const patched = await this.patchCanvas(
      projectId,
      {
        expectedRevision,
        episodeId: ep,
        updatedBy,
        upsertNodes,
      },
      ep
    );
    return { canvas: patched.canvas, createdNodeIds };
  }

  async loadTemplates(): Promise<{
    schemaVersion: string;
    updatedAt: string;
    templates: Array<{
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
      nodes: Array<{
        localId: string;
        type: CanvasNode["type"];
        offset: { x: number; y: number };
        data: Record<string, unknown>;
      }>;
      edges: Array<{
        source: string;
        target: string;
        targetHandle?: CanvasEdge["targetHandle"];
        order?: number;
      }>;
    }>;
  }> {
    try {
      return await readJsonFile(this.config.templatesPath);
    } catch (err) {
      throw new StudioError(
        "INTERNAL_ERROR",
        `無法讀取工作流範本檔 ${this.config.templatesPath}: ${(err as Error).message}`,
        500
      );
    }
  }

  /**
   * 一鍵將指定工作流範本安全鋪至畫布空白區域（自動避開既有節點，遵守樂觀鎖）
   */
  async applyWorkflowTemplate(
    projectId: string,
    templateId: string,
    expectedRevision: number,
    updatedBy = "template-library",
    episodeId = DEFAULT_EPISODE_ID
  ): Promise<{
    canvas: CanvasState;
    templateName: string;
    createdNodeIds: string[];
    createdEdgeIds: string[];
  }> {
    const file = await this.loadTemplates();
    const tpl = file.templates.find((t) => t.id === templateId);
    if (!tpl) {
      throw new StudioError("NOT_FOUND", `找不到工作流範本：${templateId}`, 404);
    }

    const ep = this.normalizeEpisodeId(episodeId);
    const current = await this.getCanvas(projectId, ep);
    const maxY = current.nodes.reduce((acc, n) => Math.max(acc, n.position.y), -320);
    const baseY = current.nodes.length === 0 ? 60 : maxY + 340;
    const suffix = randomUUID().slice(0, 5);

    const idMap = new Map<string, string>();
    const newNodes: CanvasNode[] = tpl.nodes.map((n) => {
      const realId = `node_${n.localId}_${suffix}`;
      idMap.set(n.localId, realId);
      return {
        id: realId,
        type: n.type,
        position: { x: n.offset.x, y: baseY + n.offset.y },
        data: n.data,
      } as CanvasNode;
    });

    const newEdges: CanvasEdge[] = tpl.edges.map((e, idx) => {
      const src = idMap.get(e.source) || e.source;
      const tgt = idMap.get(e.target) || e.target;
      return {
        id: `edge_tpl_${suffix}_${idx + 1}`,
        source: src,
        target: tgt,
        targetHandle: e.targetHandle,
        data: e.order ? { order: e.order } : undefined,
      };
    });

    const res = await this.patchCanvas(
      projectId,
      {
        expectedRevision,
        episodeId: ep,
        updatedBy,
        upsertNodes: newNodes,
        upsertEdges: newEdges,
      },
      ep
    );

    return {
      canvas: res.canvas,
      templateName: tpl.name,
      createdNodeIds: newNodes.map((n) => n.id),
      createdEdgeIds: newEdges.map((e) => e.id),
    };
  }

  async listProjects(): Promise<
    Array<{
      projectId: string;
      name: string;
      updatedAt: string;
      createdAt: string;
      revision: number;
      activeAnalysisId: string | null;
      episodeCount: number;
    }>
  > {
    await this.init();
    const entries = await fs.readdir(this.config.dataDir, { withFileTypes: true });
    const results = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const paths = this.getProjectPaths(entry.name);
      try {
        const meta = ProjectMetaSchema.parse(await readJsonFile(paths.projectFile));
        const canvas = CanvasStateSchema.parse(await readJsonFile(paths.canvasFile));
        const customEps = (meta.episodes ?? []).filter(
          (e) => e.episodeId !== DEFAULT_EPISODE_ID
        ).length;
        results.push({
          projectId: meta.projectId,
          name: meta.name,
          createdAt: meta.createdAt,
          updatedAt: meta.updatedAt,
          revision: canvas.revision,
          activeAnalysisId: meta.activeAnalysisId,
          episodeCount: 1 + customEps,
        });
      } catch {
        // 忽略非專案子目錄
      }
    }
    results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return results;
  }

  async createProject(input: {
    name: string;
    projectId?: string;
    description?: string;
    settings?: Partial<ProjectSettings>;
  }): Promise<{ project: ProjectMeta; canvas: CanvasState; manifest: Manifest }> {
    const projectId = input.projectId
      ? sanitizeId(input.projectId, "prj")
      : `prj_${sanitizeId(input.name, "studio")}_${randomUUID().slice(0, 6)}`;

    return this.withProjectLock(projectId, async () => {
      const paths = this.getProjectPaths(projectId);
      try {
        await fs.access(paths.projectFile);
        throw new StudioError("VALIDATION_ERROR", `專案已存在：${projectId}`, 409);
      } catch (err) {
        if (err instanceof StudioError) throw err;
      }

      // 建立標準四層（＋本地快取）電影專案目錄結構
      await Promise.all([
        fs.mkdir(paths.skillsDir, { recursive: true }),
        fs.mkdir(paths.assetsDir, { recursive: true }),
        fs.mkdir(paths.scriptsDir, { recursive: true }),
        fs.mkdir(paths.mastersDir, { recursive: true }),
        fs.mkdir(paths.analysisRoot, { recursive: true }),
        fs.mkdir(paths.outputsRoot, { recursive: true }),
        fs.mkdir(paths.jobsRoot, { recursive: true }),
      ]);

      const now = new Date().toISOString();
      const settings = ProjectSettingsSchema.parse(input.settings ?? {});
      const project = ProjectMetaSchema.parse({
        schemaVersion: "1.0.0",
        projectId,
        name: input.name.trim(),
        description: input.description,
        createdAt: now,
        updatedAt: now,
        settings,
        activeAnalysisId: null,
        episodes: [
          {
            episodeId: DEFAULT_EPISODE_ID,
            name: "主畫布（總覽）",
            createdAt: now,
            updatedAt: now,
            nodeCount: 0,
            revision: 1,
          },
        ],
        activeEpisodeId: DEFAULT_EPISODE_ID,
      });

      const canvas = CanvasStateSchema.parse({
        projectId,
        episodeId: DEFAULT_EPISODE_ID,
        revision: 1,
        updatedAt: now,
        updatedBy: "system",
        viewport: { x: 0, y: 0, zoom: 0.9 },
        nodes: [],
        edges: [],
      });

      const manifest = ManifestSchema.parse({
        schemaVersion: "1.0.0",
        projectId,
        updatedAt: now,
        revision: 1,
        projectRoot: paths.root,
        directories: {
          skills: paths.skillsDir,
          assets: paths.assetsDir,
          scripts: paths.scriptsDir,
          masters: paths.mastersDir,
          cache: paths.cacheDir,
        },
        assets: [],
        analyses: [],
        outputs: [],
      });

      await writeJsonAtomic(paths.projectFile, project);
      await writeJsonAtomic(paths.canvasFile, canvas);
      await writeJsonAtomic(paths.manifestFile, manifest);

      this.eventBus.publish(projectId, "project.updated", {
        action: "created",
        project,
      });

      return { project, canvas, manifest };
    });
  }

  async getProjectMeta(projectId: string): Promise<ProjectMeta> {
    const paths = this.getProjectPaths(projectId);
    try {
      return ProjectMetaSchema.parse(await readJsonFile(paths.projectFile));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到專案：${projectId}`, 404);
    }
  }

  async updateProjectSettings(
    projectId: string,
    patch: Partial<ProjectSettings> & { name?: string; activeAnalysisId?: string | null }
  ): Promise<ProjectMeta> {
    return this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const { name, activeAnalysisId, ...settingFields } = patch;
      const updated = ProjectMetaSchema.parse({
        ...meta,
        ...(name ? { name: name.trim() } : {}),
        ...(activeAnalysisId !== undefined ? { activeAnalysisId } : {}),
        settings: ProjectSettingsSchema.parse({
          ...meta.settings,
          ...settingFields,
        }),
        updatedAt: new Date().toISOString(),
      });
      await writeJsonAtomic(this.getProjectPaths(projectId).projectFile, updated);
      this.eventBus.publish(projectId, "project.updated", { project: updated });
      return updated;
    });
  }

  async listEpisodes(projectId: string): Promise<EpisodeMeta[]> {
    const meta = await this.getProjectMeta(projectId);
    const stored = new Map<string, EpisodeMeta>();
    for (const ep of meta.episodes ?? []) {
      stored.set(ep.episodeId, ep);
    }

    const defaultEntry: EpisodeMeta = stored.get(DEFAULT_EPISODE_ID) ?? {
      episodeId: DEFAULT_EPISODE_ID,
      name: "主畫布（總覽）",
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    };

    const ordered: EpisodeMeta[] = [
      defaultEntry,
      ...(meta.episodes ?? []).filter((e) => e.episodeId !== DEFAULT_EPISODE_ID),
    ];

    const enriched: EpisodeMeta[] = [];
    for (const ep of ordered) {
      try {
        const c = await this.getCanvas(projectId, ep.episodeId);
        enriched.push(
          EpisodeMetaSchema.parse({
            ...ep,
            nodeCount: c.nodes.length,
            revision: c.revision,
            updatedAt: c.updatedAt || ep.updatedAt,
          })
        );
      } catch {
        enriched.push(
          EpisodeMetaSchema.parse({
            ...ep,
            nodeCount: ep.nodeCount ?? 0,
            revision: ep.revision ?? 1,
          })
        );
      }
    }
    return enriched;
  }

  async createEpisode(
    projectId: string,
    input: { name: string; description?: string; copyAssetNodes?: boolean }
  ): Promise<{ episode: EpisodeMeta; episodes: EpisodeMeta[]; canvas: CanvasState }> {
    const trimmed = input.name.trim();
    if (!trimmed) {
      throw new StudioError("VALIDATION_ERROR", "集數／子集名稱不可為空", 400);
    }
    const episodeId = `ep_${sanitizeId(trimmed, "sub").slice(0, 26)}_${randomUUID().slice(0, 4)}`;

    return this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const now = new Date().toISOString();
      const paths = this.getProjectPaths(projectId);
      const epCanvasFile = this.getCanvasFilePath(projectId, episodeId);

      let initialNodes: CanvasNode[] = [];
      if (input.copyAssetNodes) {
        const manifest = await this.getManifest(projectId);
        initialNodes = manifest.assets.map((asset, idx) => ({
          id: `node_${asset.assetId}_${episodeId.slice(-4)}`,
          type: "asset",
          position: {
            x: 60 + Math.floor(idx / 6) * 280,
            y: 80 + (idx % 6) * 160,
          },
          data: {
            label: asset.label,
            assetId: asset.assetId,
            assetRole: asset.assetRole,
            assetCode: asset.assetCode,
            mediaType: asset.mediaType === "document" ? "image" : asset.mediaType,
            filePath: asset.absolutePath,
            httpUrl: asset.httpUrl,
            externalRefs: asset.externalRefs,
          },
        }));
      }

      const canvas = CanvasStateSchema.parse({
        projectId,
        episodeId,
        revision: 1,
        updatedAt: now,
        updatedBy: "episode-create",
        viewport: { x: 0, y: 0, zoom: 0.9 },
        nodes: initialNodes,
        edges: [],
      });
      await writeJsonAtomic(epCanvasFile, canvas);

      const episode = EpisodeMetaSchema.parse({
        episodeId,
        name: trimmed,
        description: input.description,
        createdAt: now,
        updatedAt: now,
        nodeCount: initialNodes.length,
        revision: 1,
      });

      const baseEpisodes = (meta.episodes ?? []).some(
        (e) => e.episodeId === DEFAULT_EPISODE_ID
      )
        ? meta.episodes
        : [
            {
              episodeId: DEFAULT_EPISODE_ID,
              name: "主畫布（總覽）",
              createdAt: meta.createdAt,
              updatedAt: meta.updatedAt,
            },
            ...(meta.episodes ?? []),
          ];

      const nextMeta = ProjectMetaSchema.parse({
        ...meta,
        episodes: [...baseEpisodes, episode],
        updatedAt: now,
      });
      await writeJsonAtomic(paths.projectFile, nextMeta);

      this.eventBus.publish(projectId, "project.updated", {
        action: "episode_created",
        episode,
      });

      const episodes = await this.listEpisodes(projectId);
      return { episode, episodes, canvas };
    });
  }

  async renameEpisode(
    projectId: string,
    episodeIdArg: string,
    name: string
  ): Promise<{ episode: EpisodeMeta; episodes: EpisodeMeta[] }> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new StudioError("VALIDATION_ERROR", "集數／子集名稱不可為空", 400);
    }
    const epId = this.normalizeEpisodeId(episodeIdArg);
    return this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const now = new Date().toISOString();
      const baseEpisodes = (meta.episodes ?? []).some(
        (e) => e.episodeId === DEFAULT_EPISODE_ID
      )
        ? [...meta.episodes]
        : [
            {
              episodeId: DEFAULT_EPISODE_ID,
              name: "主畫布（總覽）",
              createdAt: meta.createdAt,
              updatedAt: meta.updatedAt,
            },
            ...(meta.episodes ?? []),
          ];

      const idx = baseEpisodes.findIndex((e) => e.episodeId === epId);
      if (idx < 0) {
        throw new StudioError("NOT_FOUND", `找不到集數子集：${epId}`, 404);
      }
      baseEpisodes[idx] = { ...baseEpisodes[idx], name: trimmed, updatedAt: now };

      const nextMeta = ProjectMetaSchema.parse({
        ...meta,
        episodes: baseEpisodes,
        updatedAt: now,
      });
      await writeJsonAtomic(this.getProjectPaths(projectId).projectFile, nextMeta);
      this.eventBus.publish(projectId, "project.updated", {
        action: "episode_renamed",
        episodeId: epId,
        name: trimmed,
      });
      const episodes = await this.listEpisodes(projectId);
      const updatedEp = episodes.find((e) => e.episodeId === epId) ?? baseEpisodes[idx];
      return { episode: updatedEp, episodes };
    });
  }

  async deleteEpisode(
    projectId: string,
    episodeIdArg: string
  ): Promise<{ deleted: boolean; episodes: EpisodeMeta[] }> {
    const epId = this.normalizeEpisodeId(episodeIdArg);
    if (epId === DEFAULT_EPISODE_ID) {
      throw new StudioError("VALIDATION_ERROR", "預設主畫布不可刪除（可改名為第一集名稱）。", 400);
    }
    return this.withProjectLock(projectId, async () => {
      const meta = await this.getProjectMeta(projectId);
      const paths = this.getProjectPaths(projectId);
      const exists = (meta.episodes ?? []).some((e) => e.episodeId === epId);
      if (!exists) {
        throw new StudioError("NOT_FOUND", `找不到集數子集：${epId}`, 404);
      }

      await fs.rm(path.join(paths.episodesRoot, epId), { recursive: true, force: true });
      const nextEpisodes = (meta.episodes ?? []).filter((e) => e.episodeId !== epId);
      const nextMeta = ProjectMetaSchema.parse({
        ...meta,
        episodes: nextEpisodes,
        activeEpisodeId:
          meta.activeEpisodeId === epId ? DEFAULT_EPISODE_ID : meta.activeEpisodeId,
        updatedAt: new Date().toISOString(),
      });
      await writeJsonAtomic(paths.projectFile, nextMeta);

      const defaultCanvas = await this.getCanvas(projectId, DEFAULT_EPISODE_ID);
      await this.syncManifestOutputsLocked(projectId, defaultCanvas);

      this.eventBus.publish(projectId, "project.updated", {
        action: "episode_deleted",
        episodeId: epId,
      });

      const episodes = await this.listEpisodes(projectId);
      return { deleted: true, episodes };
    });
  }

  /**
   * 依 nodeId 反查所屬集數子畫布（供無帶 episodeId 之外部 MCP / 舊任務自動定位）
   */
  async findEpisodeForNode(projectId: string, nodeId: string): Promise<string> {
    const episodes = await this.listEpisodes(projectId);
    for (const ep of episodes) {
      try {
        const c = await this.getCanvas(projectId, ep.episodeId);
        if (c.nodes.some((n) => n.id === nodeId)) {
          return ep.episodeId;
        }
      } catch {
        // ignore
      }
    }
    return DEFAULT_EPISODE_ID;
  }

  async getCanvas(
    projectId: string,
    episodeId: string = DEFAULT_EPISODE_ID
  ): Promise<CanvasState> {
    const ep = this.normalizeEpisodeId(episodeId);
    const canvasFile = this.getCanvasFilePath(projectId, ep);
    try {
      const raw = await readJsonFile<Record<string, unknown>>(canvasFile);
      return CanvasStateSchema.parse({
        ...raw,
        episodeId: ep,
      });
    } catch {
      throw new StudioError(
        "NOT_FOUND",
        `找不到專案畫布：${projectId}（集數：${ep}）`,
        404
      );
    }
  }

  async getManifest(projectId: string): Promise<Manifest> {
    const paths = this.getProjectPaths(projectId);
    try {
      return ManifestSchema.parse(await readJsonFile(paths.manifestFile));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到專案 manifest：${projectId}`, 404);
    }
  }

  /**
   * 畫布原子修補（含 expectedRevision 樂觀鎖、多集數子畫布、提示詞版本保留、與 SSE 即時廣播）
   */
  async patchCanvas(
    projectId: string,
    req: PatchCanvasRequest,
    episodeIdArg?: string
  ): Promise<{
    canvas: CanvasState;
    updatedNodeIds: string[];
    deletedNodeIds: string[];
  }> {
    const ep = this.normalizeEpisodeId(episodeIdArg ?? req.episodeId);
    return this.withProjectLock(projectId, async () => {
      const paths = this.getProjectPaths(projectId);
      const canvasFile = this.getCanvasFilePath(projectId, ep);
      const current = await this.getCanvas(projectId, ep);

      if (req.expectedRevision !== current.revision) {
        throw new StudioError(
          "REVISION_CONFLICT",
          `畫布版本衝突（集數 ${ep}）：預期 revision=${req.expectedRevision}，但目前最新為 revision=${current.revision}，請先重讀畫布後再寫入。`,
          409,
          {
            episodeId: ep,
            expectedRevision: req.expectedRevision,
            currentRevision: current.revision,
          }
        );
      }

      const now = new Date().toISOString();
      const author = req.updatedBy || "unknown";
      const nodeMap = new Map<string, CanvasNode>(
        current.nodes.map((n) => [n.id, n])
      );
      const edgeMap = new Map<string, CanvasEdge>(
        current.edges.map((e) => [e.id, e])
      );

      const updatedNodeIds: string[] = [];
      const deletedNodeIds: string[] = [];

      if (req.upsertNodes) {
        for (const incoming of req.upsertNodes) {
          const existing = nodeMap.get(incoming.id);
          if (
            incoming.type === "prompt" &&
            existing?.type === "prompt" &&
            existing.data.content !== incoming.data.content
          ) {
            const prevHistory = existing.data.history ?? [];
            const nextVer = prevHistory.reduce((m, h) => Math.max(m, h.version), 0) + 1;
            const cameraSnapshot: PromptHistoryCameraSnap[] = [];
            for (const edge of current.edges) {
              if (edge.target !== existing.id) continue;
              const src = current.nodes.find((n) => n.id === edge.source);
              if (src?.type !== "camera_motion") continue;
              const baselineId = src.data.pendingPromptSync
                ? src.data.appliedCameraStyleId ||
                  src.data.changeRequest?.fromCameraStyleId ||
                  src.data.cameraStyleId
                : src.data.cameraStyleId;
              cameraSnapshot.push({
                cameraNodeId: src.id,
                shotNumber: src.data.shotNumber,
                timeRangeLabel: src.data.timeRangeLabel,
                usedByShots:
                  src.data.usedByShots && src.data.usedByShots.length > 0
                    ? src.data.usedByShots
                    : undefined,
                cameraStyleId: baselineId,
                label: baselineId === src.data.cameraStyleId ? src.data.label : undefined,
              });
            }
            const mergedHistory = [
              ...prevHistory,
              {
                version: nextVer,
                savedAt: now,
                author,
                content: existing.data.content,
                reason: req.changeReason?.trim().slice(0, 240) || undefined,
                cameraSnapshot: cameraSnapshot.length > 0 ? cameraSnapshot : undefined,
              },
            ].slice(-30);
            nodeMap.set(incoming.id, {
              ...incoming,
              data: {
                ...incoming.data,
                history:
                  incoming.data.history && incoming.data.history.length > prevHistory.length
                    ? incoming.data.history
                    : mergedHistory,
              },
            });
          } else {
            nodeMap.set(incoming.id, incoming);
          }
          updatedNodeIds.push(incoming.id);
        }
      }

      if (req.deleteNodeIds) {
        const delSet = new Set(req.deleteNodeIds);
        for (const id of delSet) {
          if (nodeMap.delete(id)) {
            deletedNodeIds.push(id);
          }
        }
        for (const [edgeId, edge] of edgeMap.entries()) {
          if (delSet.has(edge.source) || delSet.has(edge.target)) {
            edgeMap.delete(edgeId);
          }
        }
      }

      if (req.upsertEdges) {
        for (const edge of req.upsertEdges) {
          edgeMap.set(edge.id, edge);
        }
      }

      if (req.deleteEdgeIds) {
        for (const edgeId of req.deleteEdgeIds) {
          edgeMap.delete(edgeId);
        }
      }

      const nextCanvas = CanvasStateSchema.parse({
        projectId,
        episodeId: ep,
        revision: current.revision + 1,
        updatedAt: now,
        updatedBy: author,
        viewport: req.viewport ?? current.viewport,
        nodes: Array.from(nodeMap.values()),
        edges: Array.from(edgeMap.values()),
      });

      await writeJsonAtomic(canvasFile, nextCanvas);

      // 同步更新 project.json 中該集數的節點數與 updatedAt
      const meta = await this.getProjectMeta(projectId);
      const nextEpisodes = (meta.episodes ?? []).map((e) =>
        e.episodeId === ep
          ? {
              ...e,
              nodeCount: nextCanvas.nodes.length,
              revision: nextCanvas.revision,
              updatedAt: now,
            }
          : e
      );
      await writeJsonAtomic(paths.projectFile, {
        ...meta,
        episodes: nextEpisodes,
        updatedAt: now,
      });
      await this.syncManifestOutputsLocked(projectId, nextCanvas);

      this.eventBus.publish(projectId, "canvas.updated", {
        episodeId: ep,
        revision: nextCanvas.revision,
        updatedBy: author,
        updatedNodeIds,
        deletedNodeIds,
      });

      return { canvas: nextCanvas, updatedNodeIds, deletedNodeIds };
    });
  }

  /**
   * 原子還原指定提示詞節點至歷史版本（還原前自動將目前內容與運鏡快照備份至 history，確保 100% 可反悔）
   */
  async restorePromptVersion(
    projectId: string,
    opts: {
      expectedRevision: number;
      episodeId?: string;
      promptNodeId: string;
      targetVersion: number;
      restoreCameraCards?: boolean;
      updatedBy?: string;
    }
  ): Promise<{
    canvas: CanvasState;
    restoredVersion: number;
    backupVersion: number;
    restoredCameraNodeIds: string[];
  }> {
    const ep = this.normalizeEpisodeId(opts.episodeId);
    const shouldRestoreCams = opts.restoreCameraCards !== false;
    const styleLib = shouldRestoreCams
      ? await this.loadStyleLibrary().catch(() => null)
      : null;
    const camPresetMap = new Map(
      (styleLib?.cameraStyles ?? []).map((c) => [c.id, c])
    );

    return this.withProjectLock(projectId, async () => {
      const paths = this.getProjectPaths(projectId);
      const canvasFile = this.getCanvasFilePath(projectId, ep);
      const current = await this.getCanvas(projectId, ep);

      if (opts.expectedRevision !== current.revision) {
        throw new StudioError(
          "REVISION_CONFLICT",
          `畫布版本衝突（集數 ${ep}）：預期 revision=${opts.expectedRevision}，但目前最新為 revision=${current.revision}，請先重讀畫布後再還原。`,
          409,
          {
            episodeId: ep,
            expectedRevision: opts.expectedRevision,
            currentRevision: current.revision,
          }
        );
      }

      const promptNode = current.nodes.find(
        (n): n is Extract<CanvasNode, { type: "prompt" }> =>
          n.id === opts.promptNodeId && n.type === "prompt"
      );
      if (!promptNode) {
        throw new StudioError(
          "NOT_FOUND",
          `找不到提示詞節點：${opts.promptNodeId}`,
          404
        );
      }

      const history = promptNode.data.history ?? [];
      const targetEntry = history.find((h) => h.version === opts.targetVersion);
      if (!targetEntry) {
        throw new StudioError(
          "NOT_FOUND",
          `找不到提示詞歷史版本 v${opts.targetVersion}`,
          404
        );
      }

      const now = new Date().toISOString();
      const author = opts.updatedBy || "web-ui";
      const nodeMap = new Map<string, CanvasNode>(
        current.nodes.map((n) => [n.id, n])
      );

      // 備份還原前的目前內容＋連入運鏡快照，讓使用者隨時能切回（與 patchCanvas 相同：待改卡保留基準運鏡 ID）
      const linkedCamIds = new Set<string>();
      const currentCamSnapshot: PromptHistoryCameraSnap[] = [];
      for (const edge of current.edges) {
        if (edge.target !== promptNode.id) continue;
        const src = nodeMap.get(edge.source);
        if (src?.type !== "camera_motion") continue;
        linkedCamIds.add(src.id);
        const baselineId = src.data.pendingPromptSync
          ? src.data.appliedCameraStyleId ||
            src.data.changeRequest?.fromCameraStyleId ||
            src.data.cameraStyleId
          : src.data.cameraStyleId;
        currentCamSnapshot.push({
          cameraNodeId: src.id,
          shotNumber: src.data.shotNumber,
          timeRangeLabel: src.data.timeRangeLabel,
          usedByShots:
            src.data.usedByShots && src.data.usedByShots.length > 0
              ? src.data.usedByShots
              : undefined,
          cameraStyleId: baselineId,
          label: baselineId === src.data.cameraStyleId ? src.data.label : undefined,
        });
      }

      const maxPrevVer = history.reduce((m, h) => Math.max(m, h.version), 0);
      const backupVersion = maxPrevVer + 1;
      const nextHistory = [
        ...history,
        {
          version: backupVersion,
          savedAt: now,
          author,
          content: promptNode.data.content,
          reason: `還原至 v${opts.targetVersion} 前自動備份`,
          cameraSnapshot:
            currentCamSnapshot.length > 0 ? currentCamSnapshot : undefined,
        },
      ].slice(-30);

      nodeMap.set(promptNode.id, {
        ...promptNode,
        data: {
          ...promptNode.data,
          content: targetEntry.content,
          history: nextHistory,
        },
      });

      const updatedNodeIds: string[] = [promptNode.id];
      const restoredCameraNodeIds: string[] = [];

      if (shouldRestoreCams && targetEntry.cameraSnapshot?.length) {
        for (const snap of targetEntry.cameraSnapshot) {
          if (!linkedCamIds.has(snap.cameraNodeId)) continue;
          const camNode = nodeMap.get(snap.cameraNodeId);
          if (!camNode || camNode.type !== "camera_motion") continue;
          const preset = camPresetMap.get(snap.cameraStyleId);
          const shotTag = camNode.data.shotNumber || snap.shotNumber || "SH01";
          const nextLabel =
            snap.label ||
            (preset ? `${shotTag} · ${preset.name}` : camNode.data.label);
          nodeMap.set(camNode.id, {
            ...camNode,
            data: {
              ...camNode.data,
              label: nextLabel,
              cameraStyleId: snap.cameraStyleId,
              appliedCameraStyleId: snap.cameraStyleId,
              feelingEffect: preset?.feelingEffect ?? camNode.data.feelingEffect,
              focalLengthHint:
                preset?.focalLengthHint ?? camNode.data.focalLengthHint,
              cameraMoveSummary:
                preset?.physicalMovePrompt ?? camNode.data.cameraMoveSummary,
              usedByShots:
                snap.usedByShots && snap.usedByShots.length > 0
                  ? snap.usedByShots
                  : camNode.data.usedByShots,
              pendingPromptSync: false,
              changeRequest: undefined,
              lastSyncedAt: now,
            },
          });
          updatedNodeIds.push(camNode.id);
          restoredCameraNodeIds.push(camNode.id);
        }
      }

      const nextCanvas = CanvasStateSchema.parse({
        projectId,
        episodeId: ep,
        revision: current.revision + 1,
        updatedAt: now,
        updatedBy: author,
        viewport: current.viewport,
        nodes: Array.from(nodeMap.values()),
        edges: current.edges,
      });

      await writeJsonAtomic(canvasFile, nextCanvas);

      const meta = await this.getProjectMeta(projectId);
      const nextEpisodes = (meta.episodes ?? []).map((e) =>
        e.episodeId === ep
          ? {
              ...e,
              nodeCount: nextCanvas.nodes.length,
              revision: nextCanvas.revision,
              updatedAt: now,
            }
          : e
      );
      await writeJsonAtomic(paths.projectFile, {
        ...meta,
        episodes: nextEpisodes,
        updatedAt: now,
      });
      await this.syncManifestOutputsLocked(projectId, nextCanvas);

      this.eventBus.publish(projectId, "canvas.updated", {
        episodeId: ep,
        revision: nextCanvas.revision,
        updatedBy: author,
        updatedNodeIds,
        deletedNodeIds: [],
      });

      return {
        canvas: nextCanvas,
        restoredVersion: opts.targetVersion,
        backupVersion,
        restoredCameraNodeIds,
      };
    });
  }

  /**
   * 內部免重入鎖版本：掃描主畫布與全部集數子畫布的所有 Result 節點 takes 同步至 manifest.json
   */
  async syncManifestOutputsLocked(
    projectId: string,
    latestCanvas: CanvasState
  ): Promise<Manifest> {
    const paths = this.getProjectPaths(projectId);
    const manifest = await this.getManifest(projectId);
    const meta = await this.getProjectMeta(projectId);
    const outputs: ManifestOutputEntry[] = [];

    const epIds = new Set<string>([
      DEFAULT_EPISODE_ID,
      ...(meta.episodes ?? []).map((e) => e.episodeId),
      latestCanvas.episodeId || DEFAULT_EPISODE_ID,
    ]);

    for (const epId of epIds) {
      let c: CanvasState | null = null;
      if (epId === (latestCanvas.episodeId || DEFAULT_EPISODE_ID)) {
        c = latestCanvas;
      } else {
        try {
          c = await this.getCanvas(projectId, epId);
        } catch {
          c = null;
        }
      }
      if (!c) continue;
      for (const node of c.nodes) {
        if (node.type !== "result") continue;
        for (const take of node.data.takes) {
          outputs.push({
            nodeId: node.id,
            takeId: take.takeId,
            jobId: take.jobId,
            mediaType: take.mediaType,
            relativePath:
              take.relativePath || toPosixPath(path.relative(paths.root, take.filePath)),
            absolutePath: take.filePath,
            httpUrl: take.httpUrl,
            thumbPath: take.thumbPath,
            thumbUrl: take.thumbUrl,
            durationSec: take.durationSec,
            resolution: take.resolution,
            selected: node.data.selectedTakeId === take.takeId,
            createdAt: take.createdAt,
          });
        }
      }
    }

    const updated = ManifestSchema.parse({
      ...manifest,
      revision: latestCanvas.revision,
      updatedAt: new Date().toISOString(),
      outputs,
    });
    await writeJsonAtomic(paths.manifestFile, updated);
    return updated;
  }

  /**
   * 驗證外部匯入路徑是否位於白名單目錄（嚴防路徑穿越讀取系統或敏感金鑰檔）
   */
  assertAllowedImportPath(sourcePath: string): string {
    const resolved = path.resolve(sourcePath);
    const ok = this.config.allowedImportRoots.some((root) => {
      const rel = path.relative(root, resolved);
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
    if (!ok) {
      throw new StudioError(
        "FORBIDDEN_PATH",
        `拒絕存取非白名單路徑：${resolved}。僅允許從 ALLOWED_IMPORT_ROOTS 匯入素材。`,
        403
      );
    }
    return resolved;
  }

  /**
   * 匯入本地白名單路徑或上傳檔案至 `02_人設與場景資產/`，可選擇同時新增至畫布
   */
  async registerAsset(input: {
    projectId: string;
    fileBuffer?: Buffer;
    sourcePath?: string;
    originalFileName: string;
    label?: string;
    assetRole?: AssetRole;
    assetCode?: string;
    mediaType?: "image" | "video" | "audio" | "document";
    renoiseMaterialId?: string;
    addToCanvas?: boolean;
    episodeId?: string;
    expectedRevision?: number;
    updatedBy?: string;
  }): Promise<{ asset: AssetRecord; nodeId?: string; revision: number }> {
    const { projectId } = input;
    let buffer: Buffer;

    if (input.fileBuffer) {
      buffer = input.fileBuffer;
    } else if (input.sourcePath) {
      const safeSource = this.assertAllowedImportPath(input.sourcePath);
      try {
        buffer = await fs.readFile(safeSource);
      } catch (err) {
        throw new StudioError(
          "NOT_FOUND",
          `無法讀取來源素材 ${safeSource}: ${(err as Error).message}`,
          404
        );
      }
    } else {
      throw new StudioError("VALIDATION_ERROR", "必須提供 fileBuffer 或 sourcePath", 400);
    }

    const ext = path.extname(input.originalFileName).toLowerCase() || ".bin";
    const baseName = path
      .basename(input.originalFileName, ext)
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, "_")
      .slice(0, 60);
    const assetId = `ast_${randomUUID().slice(0, 8)}`;
    const prefix = input.assetCode ? `${input.assetCode}_` : "";
    const storedFileName = `${prefix}${baseName || assetId}${ext}`;

    const inferredType =
      input.mediaType ||
      ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)
        ? "image"
        : [".mp4", ".mov", ".webm", ".mkv"].includes(ext)
        ? "video"
        : [".wav", ".mp3", ".m4a", ".ogg", ".flac"].includes(ext)
        ? "audio"
        : "document");

    const record = await this.withProjectLock(projectId, async () => {
      await this.getProjectMeta(projectId);
      const paths = this.getProjectPaths(projectId);
      await fs.mkdir(paths.assetsDir, { recursive: true });

      // 若檔名已存在則補上短 ID 避免覆蓋
      let finalName = storedFileName;
      let absPath = path.join(paths.assetsDir, finalName);
      try {
        await fs.access(absPath);
        finalName = `${prefix}${baseName}_${assetId.slice(-4)}${ext}`;
        absPath = path.join(paths.assetsDir, finalName);
      } catch {
        // 檔名可用
      }

      await fs.writeFile(absPath, buffer);
      const relativePath = toPosixPath(path.relative(paths.root, absPath));
      const asset: AssetRecord = {
        assetId,
        label: input.label || baseName || finalName,
        assetRole: input.assetRole || "other",
        assetCode: input.assetCode,
        mediaType: inferredType,
        fileName: finalName,
        relativePath,
        absolutePath: absPath,
        httpUrl: this.buildMediaUrl(projectId, relativePath),
        sizeBytes: buffer.byteLength,
        createdAt: new Date().toISOString(),
        externalRefs: input.renoiseMaterialId
          ? { renoiseMaterialId: input.renoiseMaterialId }
          : undefined,
      };

      const manifest = await this.getManifest(projectId);
      const updatedManifest = ManifestSchema.parse({
        ...manifest,
        updatedAt: new Date().toISOString(),
        assets: [...manifest.assets, asset],
      });
      await writeJsonAtomic(paths.manifestFile, updatedManifest);

      this.eventBus.publish(projectId, "asset.imported", { asset });
      return { asset, revision: updatedManifest.revision };
    });

    if (input.addToCanvas) {
      const ep = this.normalizeEpisodeId(input.episodeId);
      const currentCanvas = await this.getCanvas(projectId, ep);
      const expectedRevision = input.expectedRevision ?? currentCanvas.revision;
      const nodeId = `node_${record.asset.assetId}`;
      const existingAssetsCount = currentCanvas.nodes.filter(
        (n) => n.type === "asset"
      ).length;
      const patchRes = await this.patchCanvas(
        projectId,
        {
          expectedRevision,
          episodeId: ep,
          updatedBy: input.updatedBy || "asset-import",
          upsertNodes: [
            {
              id: nodeId,
              type: "asset",
              position: { x: 80, y: 80 + existingAssetsCount * 220 },
              data: {
                label: record.asset.label,
                assetId: record.asset.assetId,
                assetRole: record.asset.assetRole,
                assetCode: record.asset.assetCode,
                mediaType:
                  record.asset.mediaType === "document"
                    ? "image"
                    : record.asset.mediaType,
                filePath: record.asset.absolutePath,
                httpUrl: record.asset.httpUrl,
                externalRefs: record.asset.externalRefs,
              },
            },
          ],
        },
        ep
      );
      return {
        asset: record.asset,
        nodeId,
        revision: patchRes.canvas.revision,
      };
    }

    return record;
  }

  /**
   * 匯入既有的 `Renoise_素材ID對照表.json`，將 C/E/P/S/A 角色場景音色批次註冊進資產表（並可選擇掛載到畫布）
   */
  async importRenoiseMaterialMap(
    projectId: string,
    rawJson: Record<string, unknown>,
    options: { addToCanvas?: boolean; episodeId?: string; updatedBy?: string } = {}
  ): Promise<{ importedCount: number; assets: AssetRecord[]; revision: number }> {
    const groups: Array<{
      key: string;
      role: AssetRole;
      mediaType: "image" | "audio" | "video";
    }> = [
      { key: "characters", role: "character", mediaType: "image" },
      { key: "props", role: "prop", mediaType: "image" },
      { key: "scenes", role: "scene", mediaType: "image" },
      { key: "audio", role: "audio", mediaType: "audio" },
    ];

    const created: AssetRecord[] = [];
    const now = new Date().toISOString();

    const revision = await this.withProjectLock(projectId, async () => {
      const paths = this.getProjectPaths(projectId);
      const manifest = await this.getManifest(projectId);
      const existingByMatId = new Set(
        manifest.assets
          .map((a) => a.externalRefs?.renoiseMaterialId)
          .filter(Boolean)
      );

      for (const group of groups) {
        const section = rawJson[group.key];
        if (!section || typeof section !== "object") continue;
        for (const [entryName, matIdVal] of Object.entries(
          section as Record<string, unknown>
        )) {
          if (typeof matIdVal !== "string") continue;
          if (existingByMatId.has(matIdVal)) continue;
          const codeMatch = entryName.match(/^([A-Z]\d+)_/);
          const assetId = `ast_rn_${randomUUID().slice(0, 6)}`;
          const asset: AssetRecord = {
            assetId,
            label: entryName,
            assetRole: group.role,
            assetCode: codeMatch ? codeMatch[1] : undefined,
            mediaType: group.mediaType,
            fileName: `${entryName}.ref.json`,
            relativePath: `${FOUR_TIER_DIRS.assets}/${entryName}`,
            absolutePath: path.join(paths.assetsDir, entryName),
            httpUrl: "",
            sizeBytes: 0,
            createdAt: now,
            externalRefs: { renoiseMaterialId: matIdVal },
          };
          created.push(asset);
          existingByMatId.add(matIdVal);
        }
      }

      // 同時保留原始對照表到 02_人設與場景資產/
      await writeJsonAtomic(
        path.join(paths.assetsDir, "Renoise_素材ID對照表.json"),
        rawJson
      );

      const updatedManifest = ManifestSchema.parse({
        ...manifest,
        updatedAt: now,
        assets: [...manifest.assets, ...created],
      });
      await writeJsonAtomic(paths.manifestFile, updatedManifest);
      return updatedManifest.revision;
    });

    let finalRevision = revision;
    if (options.addToCanvas && created.length > 0) {
      const ep = this.normalizeEpisodeId(options.episodeId);
      const canvas = await this.getCanvas(projectId, ep);
      const baseCount = canvas.nodes.filter((n) => n.type === "asset").length;
      const newNodes: CanvasNode[] = created.map((asset, idx) => ({
        id: `node_${asset.assetId}`,
        type: "asset",
        position: { x: 60 + Math.floor((baseCount + idx) / 6) * 280, y: 80 + ((baseCount + idx) % 6) * 160 },
        data: {
          label: asset.label,
          assetId: asset.assetId,
          assetRole: asset.assetRole,
          assetCode: asset.assetCode,
          mediaType: asset.mediaType === "document" ? "image" : asset.mediaType,
          filePath: asset.absolutePath,
          httpUrl: asset.httpUrl,
          externalRefs: asset.externalRefs,
        },
      }));
      const res = await this.patchCanvas(
        projectId,
        {
          expectedRevision: canvas.revision,
          episodeId: ep,
          updatedBy: options.updatedBy || "renoise-import",
          upsertNodes: newNodes,
        },
        ep
      );
      finalRevision = res.canvas.revision;
    }

    return { importedCount: created.length, assets: created, revision: finalRevision };
  }

  // === Analysis 讀寫 ===
  async saveAnalysis(projectId: string, analysis: VideoAnalysis): Promise<void> {
    await this.withProjectLock(projectId, async () => {
      const paths = this.getProjectPaths(projectId);
      await writeJsonAtomic(analysis.analysisJsonPath, analysis);

      const manifest = await this.getManifest(projectId);
      const others = manifest.analyses.filter(
        (a) => a.analysisId !== analysis.analysisId
      );
      const entry = {
        analysisId: analysis.analysisId,
        sourceVideoPath: analysis.sourceVideoPath,
        audioTrackPath: analysis.audioTrackPath,
        analysisJsonPath: analysis.analysisJsonPath,
        contactSheetPaths: analysis.contactSheets.map((c) => c.filePath),
        shotCount: analysis.shots.length,
        createdAt: analysis.createdAt,
      };
      const updatedManifest = ManifestSchema.parse({
        ...manifest,
        updatedAt: new Date().toISOString(),
        analyses: [...others, entry],
      });
      await writeJsonAtomic(paths.manifestFile, updatedManifest);

      const meta = await this.getProjectMeta(projectId);
      await writeJsonAtomic(paths.projectFile, {
        ...meta,
        activeAnalysisId: analysis.analysisId,
        updatedAt: new Date().toISOString(),
      });

      this.eventBus.publish(projectId, "analysis.completed", {
        analysisId: analysis.analysisId,
        shotCount: analysis.shots.length,
        contactSheetCount: analysis.contactSheets.length,
      });
    });
  }

  private assertSafeResourceId(rawId: string, fieldName: string): string {
    const safe = path.basename(rawId);
    const trimmed = rawId.trim();
    if (
      !rawId ||
      rawId.length > 128 ||
      rawId !== trimmed ||
      safe !== rawId ||
      safe === "." ||
      safe === ".." ||
      rawId.endsWith(".") ||
      rawId.includes("..") ||
      /[\x00-\x1f\x7f<>:"/\\|?*]/.test(rawId) ||
      /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(rawId)
    ) {
      throw new StudioError("VALIDATION_ERROR", `無效的 ${fieldName}：${rawId.replace(/[\x00-\x1f\x7f]/g, "")}`, 400);
    }
    return safe;
  }

  async getAnalysis(projectId: string, analysisId: string): Promise<VideoAnalysis> {
    const safe = this.assertSafeResourceId(analysisId, "analysisId");
    const analysisFile = path.join(
      this.getProjectPaths(projectId).analysisRoot,
      safe,
      "analysis.json"
    );
    try {
      return VideoAnalysisSchema.parse(await readJsonFile(analysisFile));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到拉片分析：${analysisId}`, 404);
    }
  }

  async listAnalyses(projectId: string): Promise<VideoAnalysis[]> {
    const { analysisRoot } = this.getProjectPaths(projectId);
    try {
      const entries = await fs.readdir(analysisRoot, { withFileTypes: true });
      const list: VideoAnalysis[] = [];
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        try {
          const parsed = VideoAnalysisSchema.parse(
            await readJsonFile(path.join(analysisRoot, e.name, "analysis.json"))
          );
          list.push(parsed);
        } catch {
          // 略過不完整目錄
        }
      }
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return list;
    } catch {
      return [];
    }
  }

  // === Job 讀寫 ===
  private assertSafeJobId(jobId: string): string {
    return this.assertSafeResourceId(jobId, "jobId");
  }

  private parsePersistedJob(raw: unknown): JobRecord {
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      // 讀取磁碟時顯式剝除意外殘留的 continuityContext，確保零污染與容錯
      const { continuityContext: _ignored, ...cleanRaw } = raw as Record<string, unknown>;
      return JobRecordSchema.parse(cleanRaw);
    }
    return JobRecordSchema.parse(raw);
  }

  async saveJob(job: JobRecord): Promise<void> {
    const safeId = this.assertSafeJobId(job.jobId);
    await this.withProjectLock(job.projectId, async () => {
      const { jobsRoot } = this.getProjectPaths(job.projectId);
      await fs.mkdir(jobsRoot, { recursive: true });
      // 動態查詢附掛的 continuityContext 不寫入磁碟，確保每次審核皆反映最新畫布與分鏡
      const { continuityContext: _ephemeral, ...persisted } = job;
      await writeJsonAtomic(path.join(jobsRoot, `${safeId}.json`), persisted);
    });
  }

  /**
   * 於專案鎖內原子讀取→驗證→更新單一任務（杜絕併發 approveJob TOCTOU 雙重扣費競態，且無重入死鎖）
   */
  async updateJobAtomic(
    projectId: string,
    jobId: string,
    updater: (current: JobRecord) => JobRecord
  ): Promise<JobRecord> {
    const safeId = this.assertSafeJobId(jobId);
    return this.withProjectLock(projectId, async () => {
      const { jobsRoot } = this.getProjectPaths(projectId);
      const jobFile = path.join(jobsRoot, `${safeId}.json`);
      let current: JobRecord;
      try {
        current = this.parsePersistedJob(await readJsonFile(jobFile));
      } catch {
        throw new StudioError("NOT_FOUND", `找不到任務：${jobId}`, 404);
      }
      const next = updater(current);
      const { continuityContext: _ephemeral, ...persisted } = next;
      await fs.mkdir(jobsRoot, { recursive: true });
      await writeJsonAtomic(jobFile, persisted);
      return persisted;
    });
  }

  async getJob(projectId: string, jobId: string): Promise<JobRecord> {
    const safe = this.assertSafeJobId(jobId);
    const jobFile = path.join(
      this.getProjectPaths(projectId).jobsRoot,
      `${safe}.json`
    );
    try {
      return this.parsePersistedJob(await readJsonFile(jobFile));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到任務：${jobId}`, 404);
    }
  }

  async listJobs(projectId: string): Promise<JobRecord[]> {
    const { jobsRoot } = this.getProjectPaths(projectId);
    try {
      const files = await fs.readdir(jobsRoot);
      const jobs: JobRecord[] = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try {
          jobs.push(this.parsePersistedJob(await readJsonFile(path.join(jobsRoot, f))));
        } catch {
          // 忽略損壞檔
        }
      }
      jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return jobs;
    } catch {
      return [];
    }
  }

  /**
   * 確保請求的媒體路徑嚴格落在該專案資料夾內（防止路徑穿越）
   */
  resolveProjectMediaPath(projectId: string, relativePath: string): string {
    const root = this.getProjectDir(projectId);
    const resolved = path.resolve(root, relativePath);
    const rel = path.relative(root, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new StudioError("FORBIDDEN_PATH", "非法媒體路徑存取", 403);
    }
    return resolved;
  }
}
