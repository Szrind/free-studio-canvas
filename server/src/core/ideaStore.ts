import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  AgentEngineId,
  AgentRunRecord,
  AgentRunRecordSchema,
  IdeaDocumentMeta,
  IdeaDocumentMetaSchema,
  IdeaStage,
  IdeaStageParams,
  IdeaStageVersion,
  IdeaStageVersionMeta,
  IdeaStageVersionMetaSchema,
  IdeaSummary,
  IdeaSummarySchema,
  IdeaTextStagePayload,
  PromptPackPayload,
  RevisionProposal,
  RevisionProposalSchema,
  StoryboardPayload,
  StudioError,
} from "@studio/shared";
import type { StudioEventBus } from "./eventBus.js";
import { ProjectStore, readJsonFile, toPosixPath, writeJsonAtomic } from "./store.js";

const WINDOWS_RESERVED_NAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

/**
 * 跨平台檔名清理（確保輸出的 Markdown 在 Linux / macOS / Windows 同步時零報錯）
 */
export function sanitizeCrossPlatformFileName(raw: string, maxLen = 48): string {
  let cleaned = raw
    .normalize("NFKC")
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.\s]+|[_.\s]+$/g, "")
    .slice(0, maxLen)
    .replace(/[. ]+$/g, "");

  if (!cleaned) cleaned = `idea_${randomUUID().slice(0, 6)}`;
  if (WINDOWS_RESERVED_NAMES.has(cleaned.toUpperCase())) {
    cleaned = `f_${cleaned}`;
  }
  return cleaned;
}

async function writeTextAtomic(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, content, "utf8");
  await fs.rename(tmpPath, filePath);
}

export interface ScriptFileEntry {
  source: "project_scripts" | "world_bible";
  label: string;
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

/**
 * 「想法演變」獨立儲存引擎
 * - 全部 JSON 落於 `05_工作台快取/ideas/`，絕不寫入 `canvas.json`
 * - 獨立 `expectedIdeaRevision` 樂觀鎖（與主畫布 revision 解耦）
 * - 每階段定版自動雙軌輸出可讀 Markdown 至 `03_劇本與分鏡交接單/<sanitizedSlug>/`
 */
export class IdeaStore {
  private readonly ideaLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly projectStore: ProjectStore,
    private readonly eventBus: StudioEventBus
  ) {}

  async withIdeaLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.ideaLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.ideaLocks.set(lockKey, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.ideaLocks.get(lockKey) === chained) {
        this.ideaLocks.delete(lockKey);
      }
    }
  }

  getIdeasRoot(projectId: string): string {
    return path.join(this.projectStore.getProjectPaths(projectId).cacheDir, "ideas");
  }

  getIdeaDir(projectId: string, ideaId: string): string {
    const safe = this.assertSafeRecordId(ideaId, "ideaId");
    return path.join(this.getIdeasRoot(projectId), safe);
  }

  getIdeaPaths(projectId: string, ideaId: string) {
    const dir = this.getIdeaDir(projectId, ideaId);
    return {
      dir,
      metaFile: path.join(dir, "meta.json"),
      versionsDir: path.join(dir, "versions"),
      proposalsDir: path.join(dir, "proposals"),
      runsDir: path.join(dir, "runs"),
    };
  }

  getIndexFile(projectId: string): string {
    return path.join(this.getIdeasRoot(projectId), "index.json");
  }

  private async updateProjectIndex(projectId: string, meta: IdeaDocumentMeta): Promise<void> {
    await this.withIdeaLock(`index:${projectId}`, async () => {
      const idxFile = this.getIndexFile(projectId);
      let list: IdeaSummary[] = [];
      try {
        const raw = await readJsonFile<unknown[]>(idxFile);
        list = raw.map((item) => IdeaSummarySchema.parse(item));
      } catch {
        list = [];
      }
      const summary: IdeaSummary = IdeaSummarySchema.parse({
        ideaId: meta.ideaId,
        projectId: meta.projectId,
        episodeId: meta.episodeId,
        title: meta.title,
        slug: meta.slug,
        revision: meta.revision,
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt,
        currentVersions: meta.currentVersions,
        pendingProposalId: meta.pendingProposalId,
      });
      const filtered = list.filter((item) => item.ideaId !== meta.ideaId);
      filtered.unshift(summary);
      filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      await writeJsonAtomic(idxFile, filtered);
    });
  }

  async listIdeas(projectId: string): Promise<IdeaSummary[]> {
    await this.projectStore.getProjectMeta(projectId);
    const idxFile = this.getIndexFile(projectId);
    try {
      const raw = await readJsonFile<unknown[]>(idxFile);
      return raw
        .map((item) => IdeaSummarySchema.parse(item))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  }

  async createIdea(
    projectId: string,
    input: { title: string; episodeId?: string; stageParams?: IdeaStageParams }
  ): Promise<IdeaDocumentMeta> {
    const projectMeta = await this.projectStore.getProjectMeta(projectId);
    const title = input.title.trim();
    if (!title) {
      throw new StudioError("VALIDATION_ERROR", "演變單標題不可為空", 400);
    }
    const ideaId = `idea_${randomUUID().slice(0, 8)}`;
    const slug = sanitizeCrossPlatformFileName(title, 44);
    const now = new Date().toISOString();

    const meta = IdeaDocumentMetaSchema.parse({
      ideaId,
      projectId,
      episodeId: input.episodeId
        ? this.projectStore.normalizeEpisodeId(input.episodeId)
        : undefined,
      title,
      slug,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      currentVersions: {},
      derivedFromVersions: {},
      pendingProposalId: null,
      stageParams: {
        episodeLabel: title.slice(0, 24),
        aspectRatio:
          projectMeta.settings.defaultAspectRatio === "16:9" ||
          projectMeta.settings.defaultAspectRatio === "9:16"
            ? projectMeta.settings.defaultAspectRatio
            : "21:9",
        defaultPlatform: "renoise",
        defaultEngine: "happywan_auto",
        filmStock: "Kodak Vision3 500T",
        targetDurationSec: 90,
        budgetSec: 90,
        genreTone: "暗黑民俗志怪",
        includeWorldBible: true,
        ...(input.stageParams ?? {}),
      },
      activeRunIds: {},
      versionHistory: { prose: [], script: [], storyboard: [], prompts: [] },
    });

    const paths = this.getIdeaPaths(projectId, ideaId);
    await Promise.all([
      fs.mkdir(paths.versionsDir, { recursive: true }),
      fs.mkdir(paths.proposalsDir, { recursive: true }),
      fs.mkdir(paths.runsDir, { recursive: true }),
    ]);
    await writeJsonAtomic(paths.metaFile, meta);
    await this.updateProjectIndex(projectId, meta);

    this.eventBus.publish(projectId, "idea.updated", {
      ideaId,
      revision: meta.revision,
      action: "created",
    });

    return meta;
  }

  async getIdeaMeta(projectId: string, ideaId: string): Promise<IdeaDocumentMeta> {
    const paths = this.getIdeaPaths(projectId, ideaId);
    try {
      return IdeaDocumentMetaSchema.parse(await readJsonFile(paths.metaFile));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到演變單：${ideaId}`, 404);
    }
  }

  async updateIdeaMeta(
    projectId: string,
    ideaId: string,
    updater: (current: IdeaDocumentMeta) => IdeaDocumentMeta,
    expectedIdeaRevision?: number
  ): Promise<IdeaDocumentMeta> {
    return this.withIdeaLock(`idea:${projectId}:${ideaId}`, async () => {
      const current = await this.getIdeaMeta(projectId, ideaId);
      if (
        typeof expectedIdeaRevision === "number" &&
        expectedIdeaRevision !== current.revision
      ) {
        throw new StudioError(
          "REVISION_CONFLICT",
          `演變單版本衝突：預期 revision=${expectedIdeaRevision}，目前最新為 ${current.revision}，已保留您的草稿，請先刷新後對照。`,
          409,
          {
            expectedIdeaRevision,
            currentIdeaRevision: current.revision,
          }
        );
      }
      const nextRaw = updater(current);
      const next = IdeaDocumentMetaSchema.parse({
        ...nextRaw,
        revision: current.revision + 1,
        updatedAt: new Date().toISOString(),
      });
      await writeJsonAtomic(this.getIdeaPaths(projectId, ideaId).metaFile, next);
      await this.updateProjectIndex(projectId, next);
      this.eventBus.publish(projectId, "idea.updated", {
        ideaId,
        revision: next.revision,
        pendingProposalId: next.pendingProposalId,
        currentVersions: next.currentVersions,
      });
      return next;
    });
  }

  async getStageVersion<T = unknown>(
    projectId: string,
    ideaId: string,
    stage: IdeaStage,
    version?: number
  ): Promise<IdeaStageVersion<T> | null> {
    const meta = await this.getIdeaMeta(projectId, ideaId);
    const targetVer = version ?? meta.currentVersions[stage];
    if (!targetVer) return null;
    const filePath = path.join(
      this.getIdeaPaths(projectId, ideaId).versionsDir,
      `${stage}_v${targetVer}.json`
    );
    try {
      const raw = await readJsonFile<Record<string, unknown>>(filePath);
      const header = IdeaStageVersionMetaSchema.parse(raw);
      return { ...header, data: raw.data as T };
    } catch {
      return null;
    }
  }

  async saveNewStageVersion<T>(
    projectId: string,
    ideaId: string,
    input: {
      stage: IdeaStage;
      data: T;
      author: string;
      engine?: AgentEngineId;
      modelUsed?: string;
      derivedFromStageVersion?: number;
      loadedSkills?: IdeaStageVersionMeta["loadedSkills"];
      contextWarnings?: string[];
      tokens?: IdeaStageVersionMeta["tokens"];
      elapsedMs?: number;
      summary?: string;
      expectedIdeaRevision?: number;
      clearPendingProposal?: boolean;
      stageParamsPatch?: Partial<IdeaStageParams>;
    }
  ): Promise<{ meta: IdeaDocumentMeta; version: IdeaStageVersion<T> }> {
    const result = await this.withIdeaLock(`idea:${projectId}:${ideaId}`, async () => {
      const current = await this.getIdeaMeta(projectId, ideaId);
      if (
        typeof input.expectedIdeaRevision === "number" &&
        input.expectedIdeaRevision !== current.revision
      ) {
        throw new StudioError(
          "REVISION_CONFLICT",
          `演變單版本衝突：預期 revision=${input.expectedIdeaRevision}，目前最新為 ${current.revision}。`,
          409,
          {
            expectedIdeaRevision: input.expectedIdeaRevision,
            currentIdeaRevision: current.revision,
          }
        );
      }

      const prevVer = current.currentVersions[input.stage] ?? 0;
      const nextVer = prevVer + 1;
      const now = new Date().toISOString();

      const versionMeta = IdeaStageVersionMetaSchema.parse({
        version: nextVer,
        stage: input.stage,
        createdAt: now,
        author: input.author,
        engine: input.engine,
        modelUsed: input.modelUsed,
        derivedFromStageVersion: input.derivedFromStageVersion,
        loadedSkills: input.loadedSkills ?? [],
        contextWarnings: input.contextWarnings ?? [],
        tokens: input.tokens,
        elapsedMs: input.elapsedMs,
        summary: input.summary,
      });

      const versionRecord: IdeaStageVersion<T> = {
        ...versionMeta,
        data: input.data,
      };

      const paths = this.getIdeaPaths(projectId, ideaId);
      await writeJsonAtomic(
        path.join(paths.versionsDir, `${input.stage}_v${nextVer}.json`),
        versionRecord
      );

      const nextDerived = { ...current.derivedFromVersions };
      if (input.stage === "script" && input.derivedFromStageVersion) {
        nextDerived.script = input.derivedFromStageVersion;
      } else if (input.stage === "storyboard" && input.derivedFromStageVersion) {
        nextDerived.storyboard = input.derivedFromStageVersion;
      } else if (input.stage === "prompts" && input.derivedFromStageVersion) {
        nextDerived.prompts = input.derivedFromStageVersion;
      }

      const nextHistory = {
        ...current.versionHistory,
        [input.stage]: [...current.versionHistory[input.stage], versionMeta].slice(-50),
      };

      const nextMeta = IdeaDocumentMetaSchema.parse({
        ...current,
        revision: current.revision + 1,
        updatedAt: now,
        currentVersions: {
          ...current.currentVersions,
          [input.stage]: nextVer,
        },
        derivedFromVersions: nextDerived,
        pendingProposalId: input.clearPendingProposal ? null : current.pendingProposalId,
        stageParams: input.stageParamsPatch
          ? { ...current.stageParams, ...input.stageParamsPatch }
          : current.stageParams,
        versionHistory: nextHistory,
      });

      await writeJsonAtomic(paths.metaFile, nextMeta);
      await this.updateProjectIndex(projectId, nextMeta);

      // 雙軌原子輸出人類可讀 Markdown 至 03_劇本與分鏡交接單/<sanitizedSlug>/
      await this.exportStageMarkdown(projectId, nextMeta, versionRecord).catch(() => {
        // Markdown 匯出失敗不回滾核心 JSON 儲存
      });

      this.eventBus.publish(projectId, "idea.updated", {
        ideaId,
        stage: input.stage,
        version: nextVer,
        revision: nextMeta.revision,
        pendingProposalId: nextMeta.pendingProposalId,
      });

      return { meta: nextMeta, version: versionRecord };
    });

    return result;
  }

  async getFullIdeaBundle(projectId: string, ideaId: string) {
    const meta = await this.getIdeaMeta(projectId, ideaId);
    const [prose, script, storyboard, prompts, pendingProposal, recentRuns] =
      await Promise.all([
        this.getStageVersion<IdeaTextStagePayload>(projectId, ideaId, "prose"),
        this.getStageVersion<IdeaTextStagePayload>(projectId, ideaId, "script"),
        this.getStageVersion<StoryboardPayload>(projectId, ideaId, "storyboard"),
        this.getStageVersion<PromptPackPayload>(projectId, ideaId, "prompts"),
        meta.pendingProposalId
          ? this.getProposal(projectId, ideaId, meta.pendingProposalId).catch(() => null)
          : Promise.resolve(null),
        this.listRuns(projectId, ideaId, 12),
      ]);
    return {
      meta,
      stages: { prose, script, storyboard, prompts },
      pendingProposal,
      recentRuns,
    };
  }

  private assertSafeRecordId(rawId: string, fieldName: string): string {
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
      throw new StudioError(
        "VALIDATION_ERROR",
        `無效的 ${fieldName}：${rawId.replace(/[\x00-\x1f\x7f]/g, "")}`,
        400
      );
    }
    return safe;
  }

  // === Proposal 讀寫 ===
  async saveProposal(
    projectId: string,
    ideaId: string,
    proposal: RevisionProposal
  ): Promise<void> {
    const parsed = RevisionProposalSchema.parse(proposal);
    const safe = this.assertSafeRecordId(parsed.proposalId, "proposalId");
    const filePath = path.join(
      this.getIdeaPaths(projectId, ideaId).proposalsDir,
      `${safe}.json`
    );
    await writeJsonAtomic(filePath, parsed);
  }

  async getProposal(
    projectId: string,
    ideaId: string,
    proposalId: string
  ): Promise<RevisionProposal> {
    const safe = this.assertSafeRecordId(proposalId, "proposalId");
    const filePath = path.join(
      this.getIdeaPaths(projectId, ideaId).proposalsDir,
      `${safe}.json`
    );
    try {
      return RevisionProposalSchema.parse(await readJsonFile(filePath));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到修訂提案：${proposalId}`, 404);
    }
  }

  // === Run 紀錄讀寫 ===
  async saveRun(run: AgentRunRecord): Promise<void> {
    const parsed = AgentRunRecordSchema.parse(run);
    const safe = this.assertSafeRecordId(parsed.runId, "runId");
    const filePath = path.join(
      this.getIdeaPaths(parsed.projectId, parsed.ideaId).runsDir,
      `${safe}.json`
    );
    await writeJsonAtomic(filePath, parsed);
  }

  async getRun(
    projectId: string,
    ideaId: string,
    runId: string
  ): Promise<AgentRunRecord> {
    const safe = this.assertSafeRecordId(runId, "runId");
    const filePath = path.join(
      this.getIdeaPaths(projectId, ideaId).runsDir,
      `${safe}.json`
    );
    try {
      return AgentRunRecordSchema.parse(await readJsonFile(filePath));
    } catch {
      throw new StudioError("NOT_FOUND", `找不到執行紀錄：${runId}`, 404);
    }
  }

  async listRuns(
    projectId: string,
    ideaId: string,
    limit = 20
  ): Promise<AgentRunRecord[]> {
    const dir = this.getIdeaPaths(projectId, ideaId).runsDir;
    try {
      const files = await fs.readdir(dir);
      const runs: AgentRunRecord[] = [];
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        try {
          runs.push(AgentRunRecordSchema.parse(await readJsonFile(path.join(dir, f))));
        } catch {
          // 忽略損壞紀錄
        }
      }
      runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return runs.slice(0, limit);
    } catch {
      return [];
    }
  }

  /**
   * 服務重啟清理：將殘留 RUNNING / QUEUED 文字任務標記為 FAILED (SERVER_RESTARTED)，絕不自動重跑
   */
  async markInterruptedRunsOnStartup(): Promise<number> {
    let count = 0;
    const projects = await this.projectStore.listProjects().catch(() => []);
    for (const p of projects) {
      const ideas = await this.listIdeas(p.projectId).catch(() => []);
      for (const idea of ideas) {
        const runs = await this.listRuns(p.projectId, idea.ideaId, 50);
        for (const r of runs) {
          if (r.status === "RUNNING" || r.status === "QUEUED") {
            const now = new Date().toISOString();
            await this.saveRun({
              ...r,
              status: "FAILED",
              phase: "DONE",
              phaseText: "服務重啟中斷（請手動重試）",
              error: "SERVER_RESTARTED：後端服務重啟時中斷了文字任務，請點擊手動重試（未自動重扣）。",
              updatedAt: now,
              completedAt: now,
            });
            count++;
          }
        }
      }
    }
    return count;
  }

  /**
   * 雙軌輸出人類可讀 Markdown 至 `03_劇本與分鏡交接單/<sanitizedSlug>/`
   */
  async exportStageMarkdown(
    projectId: string,
    meta: IdeaDocumentMeta,
    version: IdeaStageVersion<unknown>
  ): Promise<string[]> {
    const scriptsRoot = this.projectStore.getProjectPaths(projectId).scriptsDir;
    const outDir = path.join(scriptsRoot, sanitizeCrossPlatformFileName(meta.slug, 44));
    await fs.mkdir(outDir, { recursive: true });
    const written: string[] = [];

    const frontmatter = [
      "---",
      `ideaId: ${meta.ideaId}`,
      `title: "${meta.title.replace(/"/g, '\\"')}"`,
      `stage: ${version.stage}`,
      `version: ${version.version}`,
      `author: ${version.author}`,
      ...(version.engine ? [`engine: ${version.engine}`] : []),
      ...(version.modelUsed ? [`model: ${version.modelUsed}`] : []),
      `createdAt: ${version.createdAt}`,
      "---",
      "",
    ].join("\n");

    if (version.stage === "prose") {
      const data = version.data as IdeaTextStagePayload;
      const f = path.join(outDir, `01_prose_v${version.version}.md`);
      await writeTextAtomic(f, `${frontmatter}# ${meta.title} — 正文 v${version.version}\n\n${data.outputText || ""}\n`);
      written.push(f);
    } else if (version.stage === "script") {
      const data = version.data as IdeaTextStagePayload;
      const f = path.join(outDir, `02_script_v${version.version}.md`);
      await writeTextAtomic(f, `${frontmatter}# ${meta.title} — 影視劇本 v${version.version}\n\n${data.outputText || ""}\n`);
      written.push(f);
    } else if (version.stage === "storyboard") {
      const data = version.data as StoryboardPayload;
      const bibleFile = path.join(outDir, "03_style_bible.md");
      const sb = data.styleBible;
      const bibleMd = [
        frontmatter,
        `# ${meta.title} — 視覺聖經（Style Bible）`,
        `- 畫幅：${sb.aspectRatio}`,
        `- 膠片基準：${sb.filmStock}`,
        `- 主光方向：${sb.lightingDirection || "未填"}`,
        `- 第 0 秒母色卡 (65/25/10)：${sb.colorPalette.primary65} / ${sb.colorPalette.secondary25} / ${sb.colorPalette.baseAccent10}`,
        `- 狀態單調軸：${sb.stateMonotonicAxis || "未填"}`,
        `- 聲景基線：${sb.audioBaseline || "未填"}`,
        "",
      ].join("\n");
      await writeTextAtomic(bibleFile, bibleMd);
      written.push(bibleFile);

      const sbFile = path.join(outDir, `03_storyboard_v${version.version}.md`);
      const lines: string[] = [
        frontmatter,
        `# ${meta.title} — 結構化分鏡表 v${version.version}`,
        "",
      ];
      for (const clip of data.clips) {
        lines.push(
          `## ${clip.clipId}｜${clip.title}（${clip.targetDurationSec}s · ${clip.recommendedPlatform}/${clip.recommendedEngine} · ${clip.generationMode}）`
        );
        if (clip.routeRationale) lines.push(`> 路由理由：${clip.routeRationale}`);
        lines.push("");
        const shots = data.shots.filter((s) => s.clipId === clip.clipId);
        for (const shot of shots) {
          lines.push(
            `### ${shot.shotNumber}（${shot.startSec}s–${shot.endSec}s · ${shot.durationSec}s · ${shot.shotSize} · ${shot.cameraMoveSummary}）${shot.approvalStatus === "approved_locked" ? " 🔒" : ""}`
          );
          lines.push(`- **首幀**：${shot.openingFrame}`);
          lines.push(`- **動作**：${shot.mainAction}`);
          lines.push(`- **終態**：${shot.endState}`);
          if (shot.assetCodes.length > 0) {
            lines.push(`- **資產**：${shot.assetCodes.join(", ")}`);
          }
          if (shot.dialogue.length > 0) {
            for (const d of shot.dialogue) {
              lines.push(`- **對白（${d.speakerCode}/${d.mouthSync}）**：${d.line}`);
            }
          }
          if (shot.soundHint) lines.push(`- **聲景**：${shot.soundHint}`);
          lines.push("");
        }
      }
      await writeTextAtomic(sbFile, lines.join("\n"));
      written.push(sbFile);
    } else if (version.stage === "prompts") {
      const data = version.data as PromptPackPayload;
      const f = path.join(outDir, `04_final_prompts_v${version.version}.md`);
      const lines: string[] = [
        frontmatter,
        `# ${meta.title} — 完整提示詞交接單 v${version.version}`,
        "",
      ];
      for (const clip of data.clips) {
        lines.push(
          `## ${clip.clipId}｜${clip.title}（${clip.durationSec}s · ${clip.platform}/${clip.engine} · Preset: \`${clip.presetId}\`）`
        );
        lines.push(`- 涵蓋鏡次：${clip.shotNumbers.join(", ")}`);
        lines.push(`- 原味鎖定 SHA256：\`${clip.contentSha256.slice(0, 12)}\``);
        lines.push("");
        lines.push("```text");
        lines.push(clip.compiledPrompt);
        lines.push("```");
        lines.push("");
      }
      await writeTextAtomic(f, lines.join("\n"));
      written.push(f);
    }

    return written;
  }

  /**
   * 取得此專案可唯讀參考的世界觀白名單目錄（嚴格唯讀，不修改原檔）
   */
  async resolveReadonlyWorldBibleDirs(projectId: string): Promise<string[]> {
    const projectMeta = await this.projectStore.getProjectMeta(projectId);
    const candidates = new Set<string>(
      projectMeta.settings.readonlyExternalContextPaths ?? []
    );

    const valid: string[] = [];
    for (const dir of candidates) {
      try {
        const safe = this.projectStore.assertAllowedImportPath(dir);
        const stat = await fs.stat(safe);
        if (stat.isDirectory()) {
          valid.push(safe);
        }
      } catch {
        // 不存在或不在白名單則靜默略過
      }
    }
    return valid;
  }

  /**
   * 列出專案 `03_劇本與分鏡交接單/`（與唯讀世界觀白名單）內可載入文字檔
   */
  async listScriptsFiles(projectId: string): Promise<ScriptFileEntry[]> {
    const paths = this.projectStore.getProjectPaths(projectId);
    const out: ScriptFileEntry[] = [];
    const allowedExts = new Set([".md", ".txt", ".json"]);

    const walk = async (
      baseDir: string,
      curDir: string,
      source: ScriptFileEntry["source"],
      depth: number
    ) => {
      if (depth > 2) return;
      let entries;
      try {
        entries = await fs.readdir(curDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(curDir, ent.name);
        if (ent.isDirectory()) {
          await walk(baseDir, full, source, depth + 1);
        } else if (ent.isFile() && allowedExts.has(path.extname(ent.name).toLowerCase())) {
          try {
            const st = await fs.stat(full);
            const rel = toPosixPath(path.relative(baseDir, full));
            out.push({
              source,
              label: source === "world_bible" ? `[世界觀唯讀] ${rel}` : rel,
              path: source === "world_bible" ? `world_bible::${full}` : rel,
              sizeBytes: st.size,
              updatedAt: st.mtime.toISOString(),
            });
          } catch {
            // ignore
          }
        }
      }
    };

    await walk(paths.scriptsDir, paths.scriptsDir, "project_scripts", 0);
    const wbDirs = await this.resolveReadonlyWorldBibleDirs(projectId);
    for (const wbDir of wbDirs) {
      await walk(wbDir, wbDir, "world_bible", 0);
    }

    out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return out;
  }

  /**
   * 安全讀取 `03_劇本與分鏡交接單/` 或唯讀白名單文字檔（嚴防路徑穿越）
   */
  async readScriptFileContent(
    projectId: string,
    fileParam: string
  ): Promise<{ path: string; content: string; sizeBytes: number }> {
    const trimmed = (fileParam || "").trim();
    if (!trimmed) {
      throw new StudioError("VALIDATION_ERROR", "請指定要讀取的檔案路徑", 400);
    }

    let resolvedPath: string;
    if (trimmed.startsWith("world_bible::")) {
      const target = trimmed.slice("world_bible::".length);
      const wbDirs = await this.resolveReadonlyWorldBibleDirs(projectId);
      const absTarget = path.resolve(target);
      const inWb = wbDirs.some((d) => {
        const rel = path.relative(d, absTarget);
        return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
      });
      if (!inWb) {
        throw new StudioError("FORBIDDEN_PATH", "拒絕讀取白名單外的外部檔案", 403);
      }
      resolvedPath = absTarget;
    } else {
      if (trimmed.includes("..") || path.isAbsolute(trimmed)) {
        throw new StudioError("VALIDATION_ERROR", "非法路徑字元（禁止路徑穿越）", 400);
      }
      const scriptsDir = path.resolve(
        this.projectStore.getProjectPaths(projectId).scriptsDir
      );
      resolvedPath = path.resolve(scriptsDir, trimmed);
      const rel = path.relative(scriptsDir, resolvedPath);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new StudioError("VALIDATION_ERROR", "非法路徑存取", 400);
      }
    }

    try {
      const st = await fs.stat(resolvedPath);
      if (!st.isFile()) {
        throw new StudioError("NOT_FOUND", "目標不是檔案", 404);
      }
      if (st.size > 512 * 1024) {
        throw new StudioError(
          "PAYLOAD_TOO_LARGE",
          "檔案超過 512KB，請先分段擷取單集文本後再載入。",
          413
        );
      }
      const content = await fs.readFile(resolvedPath, "utf8");
      return { path: trimmed, content, sizeBytes: st.size };
    } catch (err) {
      if (err instanceof StudioError) throw err;
      throw new StudioError("NOT_FOUND", `無法讀取檔案：${trimmed}`, 404);
    }
  }
}
