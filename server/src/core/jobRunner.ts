import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  CanvasEdge,
  CanvasNode,
  JobRecord,
  QuoteResult,
  StudioError,
  TakeRecord,
} from "@studio/shared";
import type { StudioEventBus } from "./eventBus.js";
import { runMediaTool } from "./execTool.js";
import { ProjectStore, toPosixPath } from "./store.js";
import type {
  MediaProvider,
  ResolvedExecutionContext,
  ResolvedMediaRef,
} from "../providers/types.js";
import { VeniceProvider } from "../providers/veniceProvider.js";
import { RenoiseProvider } from "../providers/renoiseProvider.js";
import type { RenoiseMcpClient } from "../providers/renoiseMcpClient.js";

/**
 * 任務調度器 ＋ 扣費人工核准閘門（Approval Gate）＋ 進度推播 ＋ 版本櫃落盤
 */
export class JobRunner {
  private readonly providers = new Map<string, MediaProvider>();
  private readonly approvingJobKeys = new Set<string>();

  constructor(
    private readonly store: ProjectStore,
    private readonly eventBus: StudioEventBus,
    renoiseClient?: RenoiseMcpClient
  ) {
    const venice = new VeniceProvider(store.config);
    const renoise = new RenoiseProvider(store.config, renoiseClient);
    this.providers.set("venice", venice);
    this.providers.set("mock", venice);
    this.providers.set("renoise", renoise);
  }

  private getProvider(name: string): MediaProvider {
    const p = this.providers.get(name);
    if (!p) {
      throw new StudioError("VALIDATION_ERROR", `不支援的 Provider：${name}`, 400);
    }
    return p;
  }

  /**
   * 順著畫布邊收集某個 image_gen / video_gen 節點的所有上游輸入（提示詞、首尾幀、參考圖/影/音）
   */
  private async resolveNodeContext(
    projectId: string,
    nodeId: string,
    takeId = "take_preview",
    episodeId?: string
  ): Promise<{
    episodeId: string;
    ctx: ResolvedExecutionContext;
    provider: MediaProvider;
    targetNode: Extract<CanvasNode, { type: "image_gen" | "video_gen" }>;
    downstreamResultNodeId?: string;
  }> {
    const resolvedEp = episodeId
      ? this.store.normalizeEpisodeId(episodeId)
      : await this.store.findEpisodeForNode(projectId, nodeId);
    const canvas = await this.store.getCanvas(projectId, resolvedEp);
    const nodeMap = new Map(canvas.nodes.map((n) => [n.id, n]));
    const targetNode = nodeMap.get(nodeId);

    if (!targetNode) {
      throw new StudioError("NOT_FOUND", `找不到節點：${nodeId}`, 404);
    }
    if (targetNode.type !== "image_gen" && targetNode.type !== "video_gen") {
      throw new StudioError(
        "VALIDATION_ERROR",
        `節點 ${nodeId} 類型為 ${targetNode.type}，只有 image_gen 與 video_gen 可執行估價或生成。`,
        400
      );
    }

    const presetsFile = await this.store.loadPresets();
    const preset = presetsFile.presets.find((p) => p.id === targetNode.data.presetId);
    if (!preset) {
      throw new StudioError(
        "VALIDATION_ERROR",
        `在 presets.json 中找不到預設設定：${targetNode.data.presetId}`,
        400
      );
    }

    const incomingEdges = canvas.edges
      .filter((e) => e.target === nodeId)
      .sort((a, b) => (a.data?.order ?? 999) - (b.data?.order ?? 999));

    const promptParts: string[] = [];
    let firstFramePath: string | undefined;
    let endFramePath: string | undefined;
    const refImagePaths: string[] = [];
    const refVideoPaths: string[] = [];
    const refAudioPaths: string[] = [];
    const resolvedRefs: ResolvedMediaRef[] = [];

    const extractMediaInfo = (
      src: CanvasNode
    ): { path?: string; mediaType?: string; renoiseRef?: string } => {
      if (src.type === "asset") {
        return {
          path: src.data.filePath || undefined,
          mediaType: src.data.mediaType,
          renoiseRef:
            src.data.externalRefs?.renoiseMaterialId || src.data.externalRefs?.renoiseTaskId,
        };
      }
      if (src.type === "result") {
        const chosen =
          src.data.takes.find((t) => t.takeId === src.data.selectedTakeId) ??
          src.data.takes[src.data.takes.length - 1];
        return chosen
          ? {
              path: chosen.filePath,
              mediaType: chosen.mediaType,
              renoiseRef:
                chosen.externalRefs?.renoiseMaterialId || chosen.externalRefs?.renoiseTaskId,
            }
          : {};
      }
      // 若直接從 image_gen / video_gen 連過來，找它下游最近的 result 或最新 job output
      if (src.type === "image_gen" || src.type === "video_gen") {
        const linkedResultEdge = canvas.edges.find(
          (e) => e.source === src.id && nodeMap.get(e.target)?.type === "result"
        );
        if (linkedResultEdge) {
          const rNode = nodeMap.get(linkedResultEdge.target);
          if (rNode?.type === "result") {
            const chosen =
              rNode.data.takes.find((t) => t.takeId === rNode.data.selectedTakeId) ??
              rNode.data.takes[rNode.data.takes.length - 1];
            if (chosen) {
              return {
                path: chosen.filePath,
                mediaType: chosen.mediaType,
                renoiseRef:
                  chosen.externalRefs?.renoiseMaterialId || chosen.externalRefs?.renoiseTaskId,
              };
            }
          }
        }
      }
      return {};
    };

    for (const edge of incomingEdges) {
      const src = nodeMap.get(edge.source);
      if (!src) continue;

      if (src.type === "camera_motion" || edge.targetHandle === "camera_ref") {
        // 06·CAM 運鏡基準卡僅供導演視覺參考，絕不重複拼接進生片提示詞或素材輸入
        continue;
      }

      if (src.type === "prompt" || edge.targetHandle === "prompt") {
        if (src.type === "prompt" && src.data.content) {
          promptParts.push(src.data.content);
        }
        continue;
      }

      const media = extractMediaInfo(src);
      if (!media.path && !media.renoiseRef) continue;

      switch (edge.targetHandle) {
        case "first_frame":
          if (media.path) firstFramePath = media.path;
          resolvedRefs.push({
            sourceNodeId: src.id,
            role: "first_frame",
            filePath: media.path,
            mediaType: media.mediaType,
            renoiseRef: media.renoiseRef,
          });
          break;
        case "end_frame":
          if (media.path) endFramePath = media.path;
          resolvedRefs.push({
            sourceNodeId: src.id,
            role: "last_frame",
            filePath: media.path,
            mediaType: media.mediaType,
            renoiseRef: media.renoiseRef,
          });
          break;
        case "ref_videos":
          if (media.path) refVideoPaths.push(media.path);
          resolvedRefs.push({
            sourceNodeId: src.id,
            role: "reference_video",
            filePath: media.path,
            mediaType: media.mediaType || "video",
            renoiseRef: media.renoiseRef,
          });
          break;
        case "ref_audios":
          if (media.path) refAudioPaths.push(media.path);
          resolvedRefs.push({
            sourceNodeId: src.id,
            role: "reference_audio",
            filePath: media.path,
            mediaType: media.mediaType || "audio",
            renoiseRef: media.renoiseRef,
          });
          break;
        case "ref_images":
        default:
          if (media.mediaType === "video") {
            if (media.path) refVideoPaths.push(media.path);
            resolvedRefs.push({
              sourceNodeId: src.id,
              role: "reference_video",
              filePath: media.path,
              mediaType: "video",
              renoiseRef: media.renoiseRef,
            });
          } else if (media.mediaType === "audio") {
            if (media.path) refAudioPaths.push(media.path);
            resolvedRefs.push({
              sourceNodeId: src.id,
              role: "reference_audio",
              filePath: media.path,
              mediaType: "audio",
              renoiseRef: media.renoiseRef,
            });
          } else {
            if (media.path) refImagePaths.push(media.path);
            resolvedRefs.push({
              sourceNodeId: src.id,
              role: "reference_image",
              filePath: media.path,
              mediaType: "image",
              renoiseRef: media.renoiseRef,
            });
          }
          break;
      }
    }

    const downstreamEdge = canvas.edges.find(
      (e) => e.source === nodeId && nodeMap.get(e.target)?.type === "result"
    );

    const paths = this.store.getProjectPaths(projectId);
    const outputDir = path.join(paths.outputsRoot, nodeId);

    const ctx: ResolvedExecutionContext = {
      projectId,
      nodeId,
      nodeType: targetNode.type,
      preset,
      prompt: promptParts.join("\n\n"),
      params: targetNode.data.params ?? {},
      firstFramePath,
      endFramePath,
      refImagePaths,
      refVideoPaths,
      refAudioPaths,
      resolvedRefs,
      outputDir,
      takeId,
    };

    const provider = this.getProvider(preset.provider);
    return {
      episodeId: resolvedEp,
      ctx,
      provider,
      targetNode,
      downstreamResultNodeId: downstreamEdge?.target,
    };
  }

  async quoteNode(
    projectId: string,
    nodeId: string,
    episodeId?: string
  ): Promise<QuoteResult> {
    const { ctx, provider } = await this.resolveNodeContext(
      projectId,
      nodeId,
      "take_preview",
      episodeId
    );
    return provider.quote(ctx);
  }

  /**
   * 建立執行任務（嚴格執行「需人工核准才扣費」護欄）
   */
  async submitNodeRun(
    projectId: string,
    nodeId: string,
    options: {
      requestedBy: string;
      episodeId?: string;
      dryRun?: boolean;
      autoApproveFromUi?: boolean;
      note?: string;
    }
  ): Promise<{ job?: JobRecord; quote: QuoteResult; approvalRequired: boolean }> {
    const meta = await this.store.getProjectMeta(projectId);
    const { episodeId: resolvedEp, ctx, provider, targetNode, downstreamResultNodeId } =
      await this.resolveNodeContext(projectId, nodeId, "take_preview", options.episodeId);
    const quote = await provider.quote(ctx);

    if (options.dryRun) {
      return { quote, approvalRequired: false };
    }

    // 判斷是否落入待審核佇列：
    // 若專案開啟「需人工核准」，且非使用者本人在網頁 UI 直接按執行（例如來自 MCP / 外部 Agent）
    // 且（估算費用 > 免審上限 或 處於非 UI 請求的嚴格保護）→ 進入 AWAITING_APPROVAL
    const isExternalAgent = !options.autoApproveFromUi;
    const needsApproval =
      meta.settings.requireApprovalForPaidRuns &&
      isExternalAgent &&
      (quote.estimatedUsd > meta.settings.autoApproveBelowUsd ||
        meta.settings.autoApproveBelowUsd === 0);

    const now = new Date().toISOString();
    const jobId = `job_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;

    const job: JobRecord = {
      jobId,
      projectId,
      episodeId: resolvedEp,
      nodeId,
      nodeType: targetNode.type,
      status: needsApproval ? "AWAITING_APPROVAL" : "QUEUED",
      requestedBy: options.requestedBy,
      provider: quote.provider,
      presetId: quote.presetId,
      modelId: quote.modelId,
      providerMode: quote.providerMode,
      estimatedUsd: quote.estimatedUsd,
      estimatedCredits: quote.estimatedCredits,
      progressPct: 0,
      quoteSnapshot: quote,
      resultNodeId: downstreamResultNodeId,
      note: options.note,
      createdAt: now,
      updatedAt: now,
      ...(needsApproval
        ? {}
        : { approvedAt: now, approvedBy: options.requestedBy }),
    };

    await this.store.saveJob(job);
    this.eventBus.publish(
      projectId,
      needsApproval ? "job.awaiting_approval" : "job.created",
      { job }
    );

    if (!needsApproval) {
      this.dispatchExecution(job);
    }

    return { job, quote, approvalRequired: needsApproval };
  }

  async approveJob(
    projectId: string,
    jobId: string,
    approvedBy = "web-ui"
  ): Promise<JobRecord> {
    const lockKey = `${projectId}:${jobId}`;
    if (this.approvingJobKeys.has(lockKey)) {
      throw new StudioError(
        "RUN_IN_PROGRESS",
        `任務 ${jobId} 正在核准送出中，請勿重複提交。`,
        409
      );
    }
    this.approvingJobKeys.add(lockKey);
    try {
      const job = await this.store.getJob(projectId, jobId);
      if (job.status !== "AWAITING_APPROVAL" && job.status !== "FAILED") {
        throw new StudioError(
          "VALIDATION_ERROR",
          `任務 ${jobId} 目前狀態為 ${job.status}，無法核准執行。`,
          400
        );
      }

      // 同時保護 AWAITING_APPROVAL 與 FAILED：禁止將 MOCK 模式建立之任務直接於 LIVE 正式扣費模式核准執行
      if (job.providerMode === "mock" && this.store.config.providerMode === "live") {
        throw new StudioError(
          "VALIDATION_ERROR",
          "原任務屬於 MOCK 模式，目前服務已切至 LIVE 正式扣費，禁止跨模式直接核准執行；請回到畫布節點重新試算並發起。",
          400
        );
      }

      let refreshedQuote = job.quoteSnapshot;
      let nextProvider = job.provider;
      let nextPresetId = job.presetId;
      let nextModelId = job.modelId;
      let nextProviderMode = job.providerMode;
      let nextEstimatedUsd = job.estimatedUsd;
      let nextEstimatedCredits = job.estimatedCredits;

      if (job.status === "FAILED") {
        const latestQuote = await this.quoteNode(projectId, job.nodeId, job.episodeId);
        if (job.providerMode === "mock" && latestQuote.providerMode === "live") {
          throw new StudioError(
            "VALIDATION_ERROR",
            "原失敗任務屬於 MOCK 模式，試算期間服務已切至 LIVE 正式扣費，禁止跨模式重試；請回到畫布節點重新發起。",
            400
          );
        }
        refreshedQuote = latestQuote;
        nextProvider = latestQuote.provider;
        nextPresetId = latestQuote.presetId;
        nextModelId = latestQuote.modelId;
        nextProviderMode = latestQuote.providerMode;
        nextEstimatedUsd = latestQuote.estimatedUsd;
        nextEstimatedCredits = latestQuote.estimatedCredits;
      }

      const now = new Date().toISOString();
      const updated = await this.store.updateJobAtomic(projectId, jobId, (current) => {
        if (current.status !== "AWAITING_APPROVAL" && current.status !== "FAILED") {
          throw new StudioError(
            "VALIDATION_ERROR",
            `任務 ${jobId} 目前狀態為 ${current.status}，無法核准執行。`,
            400
          );
        }
        if (current.providerMode === "mock" && this.store.config.providerMode === "live") {
          throw new StudioError(
            "VALIDATION_ERROR",
            "原任務屬於 MOCK 模式，目前服務已切至 LIVE 正式扣費，禁止跨模式直接核准執行。",
            400
          );
        }
        return {
          ...current,
          status: "QUEUED",
          provider: nextProvider,
          presetId: nextPresetId,
          modelId: nextModelId,
          providerMode: nextProviderMode,
          estimatedUsd: nextEstimatedUsd,
          estimatedCredits: nextEstimatedCredits,
          creditsCharged: undefined,
          progressPct: 0,
          providerJobId: undefined,
          takeId: undefined,
          outputPath: undefined,
          outputHttpUrl: undefined,
          thumbPath: undefined,
          thumbHttpUrl: undefined,
          completedAt: undefined,
          quoteSnapshot: refreshedQuote,
          error: undefined,
          approvedAt: now,
          approvedBy,
          updatedAt: now,
        };
      });

      this.eventBus.publish(projectId, "job.updated", { job: updated });
      this.dispatchExecution(updated);
      return updated;
    } finally {
      this.approvingJobKeys.delete(lockKey);
    }
  }

  async rejectJob(projectId: string, jobId: string, reason?: string): Promise<JobRecord> {
    const updated = await this.store.updateJobAtomic(projectId, jobId, (current) => {
      if (current.status !== "AWAITING_APPROVAL") {
        throw new StudioError(
          "VALIDATION_ERROR",
          `任務 ${jobId} 狀態為 ${current.status}，只能駁回待審核任務。`,
          400
        );
      }
      return {
        ...current,
        status: "REJECTED",
        error: reason || "使用者於瀏覽器駁回扣費請求",
        updatedAt: new Date().toISOString(),
      };
    });
    this.eventBus.publish(projectId, "job.updated", { job: updated });
    return updated;
  }

  private dispatchExecution(job: JobRecord): void {
    void this.runJobBackground(job).catch(async (err) => {
      const failed: JobRecord = {
        ...(await this.store.getJob(job.projectId, job.jobId).catch(() => job)),
        status: "FAILED",
        error: err instanceof Error ? err.message : String(err),
        updatedAt: new Date().toISOString(),
      };
      await this.store.saveJob(failed);
      this.eventBus.publish(job.projectId, "job.failed", { job: failed });
    });
  }

  private async runJobBackground(initialJob: JobRecord): Promise<void> {
    let job = initialJob;

    // 決定下一個 take_N 編號
    const jobEp = job.episodeId || (await this.store.findEpisodeForNode(job.projectId, job.nodeId));
    const canvasNow = await this.store.getCanvas(job.projectId, jobEp);
    const resNode = job.resultNodeId
      ? canvasNow.nodes.find((n) => n.id === job.resultNodeId && n.type === "result")
      : undefined;
    const existingTakesCount =
      resNode && resNode.type === "result" ? resNode.data.takes.length : 0;
    const takeId = `take_${existingTakesCount + 1}`;

    const { ctx, provider } = await this.resolveNodeContext(
      job.projectId,
      job.nodeId,
      takeId,
      jobEp
    );

    const updateJob = async (patch: Partial<JobRecord>) => {
      job = { ...job, ...patch, updatedAt: new Date().toISOString() };
      await this.store.saveJob(job);
      this.eventBus.publish(job.projectId, "job.updated", { job });
    };

    await updateJob({ status: "RUNNING", progressPct: 5, takeId });

    const result = await provider.execute(ctx, {
      onQueued: async (providerJobId) => {
        await updateJob({ providerJobId, progressPct: 12 });
      },
      onProgress: async (progressPct) => {
        await updateJob({ progressPct });
      },
      onDownloading: async () => {
        await updateJob({ status: "DOWNLOADING", progressPct: 94 });
      },
      onCacheRenoiseMaterial: async (sourceNodeId, materialRef) => {
        await this.cacheRenoiseMaterialOnNode(
          job.projectId,
          sourceNodeId,
          materialRef,
          jobEp
        ).catch(() => undefined);
      },
    });

    // 若輸出為影片，用 FFmpeg 抽一張縮圖方便畫布極速預覽
    let thumbPath: string | undefined;
    let thumbUrl: string | undefined;
    const paths = this.store.getProjectPaths(job.projectId);
    if (result.mediaType === "video") {
      thumbPath = path.join(ctx.outputDir, `${takeId}_thumb.jpg`);
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-ss",
        "0.2",
        "-i",
        result.outputPath,
        "-frames:v",
        "1",
        "-vf",
        "scale=480:-2",
        "-q:v",
        "3",
        thumbPath,
      ]).catch(() => {
        thumbPath = undefined;
      });
      if (thumbPath) {
        thumbUrl = this.store.buildMediaUrl(
          job.projectId,
          toPosixPath(path.relative(paths.root, thumbPath))
        );
      }
    }

    const relOut = toPosixPath(path.relative(paths.root, result.outputPath));
    const httpUrl = this.store.buildMediaUrl(job.projectId, relOut);

    // 將新產出的 take_N 寫入下游 Result 節點（若尚無 Result 節點則自動建立並連線）
    const takeRecord: TakeRecord = {
      takeId,
      jobId: job.jobId,
      createdAt: new Date().toISOString(),
      mediaType: result.mediaType,
      filePath: result.outputPath,
      relativePath: relOut,
      httpUrl,
      thumbPath,
      thumbUrl: thumbUrl || (result.mediaType === "image" ? httpUrl : undefined),
      durationSec: result.durationSec,
      resolution: result.resolution,
      costUsd: result.actualCostUsd ?? job.estimatedUsd,
      costCredits: result.actualCostCredits ?? job.estimatedCredits,
      provider: job.provider,
      modelId: job.modelId,
      externalRefs:
        result.renoiseTaskId || result.renoiseMaterialId
          ? {
              ...(result.renoiseTaskId ? { renoiseTaskId: result.renoiseTaskId } : {}),
              ...(result.renoiseMaterialId ? { renoiseMaterialId: result.renoiseMaterialId } : {}),
            }
          : undefined,
      note: job.note,
      starred: false,
    };

    const attachedResultNodeId = await this.attachTakeToCanvas(
      job.projectId,
      job.nodeId,
      job.jobId,
      job.resultNodeId,
      takeRecord,
      jobEp
    );

    const finished: JobRecord = {
      ...job,
      status: "SUCCEEDED",
      progressPct: 100,
      creditsCharged: result.actualCostCredits ?? job.estimatedCredits,
      resultNodeId: attachedResultNodeId,
      takeId,
      outputPath: result.outputPath,
      outputHttpUrl: httpUrl,
      thumbPath,
      thumbHttpUrl: takeRecord.thumbUrl,
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveJob(finished);
    this.eventBus.publish(job.projectId, "job.completed", { job: finished });
  }

  private async attachTakeToCanvas(
    projectId: string,
    producerNodeId: string,
    jobId: string,
    preferredResultNodeId: string | undefined,
    take: TakeRecord,
    episodeId?: string
  ): Promise<string> {
    const ep = episodeId
      ? this.store.normalizeEpisodeId(episodeId)
      : await this.store.findEpisodeForNode(projectId, producerNodeId);
    // 樂觀鎖重試最多 3 次，避免與使用者拖拉節點碰撞
    for (let attempt = 0; attempt < 3; attempt++) {
      const canvas = await this.store.getCanvas(projectId, ep);
      const producer = canvas.nodes.find((n) => n.id === producerNodeId);
      let resultNode = preferredResultNodeId
        ? canvas.nodes.find((n) => n.id === preferredResultNodeId && n.type === "result")
        : undefined;

      if (!resultNode) {
        const edge = canvas.edges.find(
          (e) =>
            e.source === producerNodeId &&
            canvas.nodes.some((n) => n.id === e.target && n.type === "result")
        );
        if (edge) {
          resultNode = canvas.nodes.find((n) => n.id === edge.target && n.type === "result");
        }
      }

      const upsertNodes: CanvasNode[] = [];
      const upsertEdges: CanvasEdge[] = [];

      if (producer?.type === "image_gen") {
        upsertNodes.push({
          ...producer,
          data: { ...producer.data, latestJobId: jobId },
        });
      } else if (producer?.type === "video_gen") {
        upsertNodes.push({
          ...producer,
          data: { ...producer.data, latestJobId: jobId },
        });
      }

      let finalResultNodeId: string;
      if (resultNode && resultNode.type === "result") {
        finalResultNodeId = resultNode.id;
        upsertNodes.push({
          ...resultNode,
          data: {
            ...resultNode.data,
            selectedTakeId: take.takeId,
            takes: [...resultNode.data.takes, take],
          },
        });
      } else {
        finalResultNodeId = `node_res_${producerNodeId.slice(-10)}`;
        const basePos = producer?.position ?? { x: 900, y: 200 };
        upsertNodes.push({
          id: finalResultNodeId,
          type: "result",
          position: { x: basePos.x + 360, y: basePos.y },
          data: {
            label: `${producer?.data.label || producerNodeId} 版本櫃`,
            selectedTakeId: take.takeId,
            takes: [take],
          },
        });
        upsertEdges.push({
          id: `edge_${producerNodeId}_to_${finalResultNodeId}`,
          source: producerNodeId,
          target: finalResultNodeId,
          targetHandle: "takes_in" as const,
        });
      }

      try {
        await this.store.patchCanvas(
          projectId,
          {
            expectedRevision: canvas.revision,
            episodeId: ep,
            updatedBy: "job-runner",
            upsertNodes,
            upsertEdges: upsertEdges.length > 0 ? upsertEdges : undefined,
          },
          ep
        );
        return finalResultNodeId;
      } catch (err) {
        if (err instanceof StudioError && err.code === "REVISION_CONFLICT" && attempt < 2) {
          continue;
        }
        throw err;
      }
    }
    return preferredResultNodeId || producerNodeId;
  }

  private async cacheRenoiseMaterialOnNode(
    projectId: string,
    nodeId: string,
    materialRef: string,
    episodeId?: string
  ): Promise<void> {
    const ep = episodeId
      ? this.store.normalizeEpisodeId(episodeId)
      : await this.store.findEpisodeForNode(projectId, nodeId);
    for (let attempt = 0; attempt < 3; attempt++) {
      const canvas = await this.store.getCanvas(projectId, ep);
      const target = canvas.nodes.find((n) => n.id === nodeId);
      if (!target || target.type !== "asset") return;
      if (target.data.externalRefs?.renoiseMaterialId === materialRef) return;
      try {
        await this.store.patchCanvas(
          projectId,
          {
            expectedRevision: canvas.revision,
            episodeId: ep,
            updatedBy: "renoise-cache",
            upsertNodes: [
              {
                ...target,
                data: {
                  ...target.data,
                  externalRefs: {
                    ...(target.data.externalRefs ?? {}),
                    renoiseMaterialId: materialRef,
                  },
                },
              },
            ],
          },
          ep
        );
        return;
      } catch (err) {
        if (err instanceof StudioError && err.code === "REVISION_CONFLICT" && attempt < 2) {
          continue;
        }
        return;
      }
    }
  }

  /**
   * 服務重啟時恢復尚未完成的 Venice / Renoise 影片輪詢任務，避免浪費已送出算力
   */
  async recoverRunningJobs(): Promise<void> {
    if (this.store.config.providerMode !== "live") return;
    const projects = await this.store.listProjects();
    for (const p of projects) {
      const jobs = await this.store.listJobs(p.projectId);
      for (const j of jobs) {
        if (
          j.status === "RUNNING" &&
          (j.provider === "venice" || j.provider === "renoise") &&
          j.providerJobId
        ) {
          const provider = this.providers.get(j.provider);
          if (provider?.pollExisting && j.takeId) {
            const paths = this.store.getProjectPaths(j.projectId);
            const outPath = path.join(paths.outputsRoot, j.nodeId, `${j.takeId}.mp4`);
            void provider
              .pollExisting(j.providerJobId, j.modelId, outPath, {
                onProgress: async (pct) => {
                  await this.store.saveJob({ ...j, progressPct: pct, updatedAt: new Date().toISOString() });
                },
              })
              .then(async (res) => {
                const relOut = toPosixPath(path.relative(paths.root, res.outputPath));
                const httpUrl = this.store.buildMediaUrl(j.projectId, relOut);
                await this.store.saveJob({
                  ...j,
                  status: "SUCCEEDED",
                  progressPct: 100,
                  outputPath: res.outputPath,
                  outputHttpUrl: httpUrl,
                  completedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                });
              })
              .catch(async (err) => {
                await this.store.saveJob({
                  ...j,
                  status: "FAILED",
                  error: `重啟恢復失敗：${(err as Error).message}`,
                  updatedAt: new Date().toISOString(),
                });
              });
          }
        }
      }
    }
  }
}
