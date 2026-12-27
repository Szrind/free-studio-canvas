import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AgentEngineIdSchema,
  CameraMotionTypeSchema,
  CanvasEdge,
  CanvasNode,
  CanvasState,
  CanvasSyncClipStatus,
  IdeaDocumentMeta,
  IdeaGenerationModeSchema,
  IdeaPlatformSchema,
  IdeaStage,
  IdeaStageParamsSchema,
  IdeaStageSchema,
  IdeaStageVersion,
  IdeaTextStagePayload,
  IdeaVideoEngineSchema,
  PromptPackPayload,
  PromptPackPayloadSchema,
  StoryboardClip,
  StoryboardPayload,
  StudioError,
  inferCameraStyleId,
} from "@studio/shared";
import type { ProjectStore } from "../core/store.js";
import type { IdeaStore } from "../core/ideaStore.js";
import type { AgentRunManager } from "../core/agentRunManager.js";
import {
  buildCameraNodesForPrompt,
  buildCameraNodesFromBindings,
  buildShotCameraBindingsFromShots,
} from "../core/cameraCardsHelper.js";
import {
  applyRevisionProposalToStoryboard,
  lintCompiledClipPrompt,
  mapEngineToPresetId,
  rebindCompiledClipSameEngine,
  rehydrateStoryboard,
} from "../core/ideaValidator.js";

export interface IdeaRouteDeps {
  store: ProjectStore;
  ideaStore: IdeaStore;
  agentRunManager: AgentRunManager;
}

function pickNearestDuration(targetSec: number, supported?: string[]): string {
  const numeric = (supported ?? [])
    .map((s) => {
      const m = s.match(/^(\d+)s$/i);
      return m ? Number.parseInt(m[1], 10) : null;
    })
    .filter((n): n is number => n !== null);
  if (numeric.length === 0) {
    return `${Math.max(2, Math.min(45, Math.round(targetSec)))}s`;
  }
  let best = numeric[0];
  let bestDiff = Math.abs(best - targetSec);
  for (const n of numeric) {
    const diff = Math.abs(n - targetSec);
    if (diff < bestDiff || (diff === bestDiff && n > best)) {
      best = n;
      bestDiff = diff;
    }
  }
  return `${best}s`;
}

export const PatchIdeaStageBodySchema = z.object({
  expectedIdeaRevision: z.number().int().min(1),
  author: z.string().optional(),
  summary: z.string().optional(),
  // prose / script（同時相容 MCP 簡寫 `text` 與 REST 的 `outputText`）
  inputSource: z.enum(["upstream", "paste", "file"]).optional(),
  inputFilePath: z.string().optional(),
  inputDraftText: z.string().optional(),
  outputText: z.string().optional(),
  text: z.string().optional(),
  // storyboard: 可局部修補單鏡／跨 Clip 搬移／新建或移除空 Clip／修改視覺聖經
  storyboardPatch: z
    .object({
      shotUpdates: z
        .array(
          z.object({
            shotId: z.string(),
            patch: z.record(z.string(), z.unknown()),
          })
        )
        .optional(),
      clipUpdates: z
        .array(
          z.object({
            clipId: z.string(),
            title: z.string().optional(),
            recommendedEngine: IdeaVideoEngineSchema.optional(),
            recommendedPlatform: IdeaPlatformSchema.optional(),
            generationMode: IdeaGenerationModeSchema.optional(),
          })
        )
        .optional(),
      addClip: z
        .object({
          title: z.string().optional(),
          engine: IdeaVideoEngineSchema.optional(),
          platform: IdeaPlatformSchema.optional(),
          generationMode: IdeaGenerationModeSchema.optional(),
          afterClipId: z.string().optional(),
          moveShotIds: z.array(z.string()).optional(),
        })
        .optional(),
      deleteClipId: z.string().optional(),
      addShot: z
        .object({
          clipId: z.string(),
          afterShotId: z.string().nullable().optional(),
          shot: z.record(z.string(), z.unknown()).optional(),
        })
        .optional(),
      deleteShotId: z.string().optional(),
      styleBiblePatch: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
  // prompts: 手動微調單條 Clip 提示詞並即時重跑 0-Token Static Linter
  promptEdit: z
    .object({
      clipId: z.string(),
      compiledPrompt: z.string(),
    })
    .optional(),
  stageParamsPatch: IdeaStageParamsSchema.optional(),
});

export type PatchIdeaStageInput = z.infer<typeof PatchIdeaStageBodySchema>;

function allocateNextClipId(existingClips: StoryboardClip[]): string {
  const used = new Set(existingClips.map((c) => c.clipId.toUpperCase()));
  let maxNum = existingClips.length;
  for (const c of existingClips) {
    const m = c.clipId.match(/^CL(\d+)$/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let nextNum = maxNum + 1;
  let candidate = `CL${String(nextNum).padStart(2, "0")}`;
  while (used.has(candidate.toUpperCase())) {
    nextNum++;
    candidate = `CL${String(nextNum).padStart(2, "0")}`;
  }
  return candidate;
}

/**
 * 依 clips 陣列順序穩定分組重排 shots，確保跨 Clip 搬移／拆段後 SH01.. 與時間碼連續不跳號
 */
function reorderShotsByClipOrder(
  clips: StoryboardClip[],
  shots: StoryboardPayload["shots"]
): StoryboardPayload["shots"] {
  const byClip = new Map<string, StoryboardPayload["shots"]>();
  for (const c of clips) {
    byClip.set(c.clipId, []);
  }
  const orphans: StoryboardPayload["shots"] = [];
  for (const s of shots) {
    const bucket = byClip.get(s.clipId);
    if (bucket) {
      bucket.push(s);
    } else {
      orphans.push(s);
    }
  }
  const ordered: StoryboardPayload["shots"] = [];
  for (const c of clips) {
    const bucket = byClip.get(c.clipId);
    if (bucket) ordered.push(...bucket);
  }
  ordered.push(...orphans);
  return ordered;
}

/**
 * 共用階段修補邏輯（供 REST PATCH 與 MCP `patch_idea_stage` 共用，嚴守鎖定鏡保護與水合）
 */
export async function patchIdeaStageCore(
  deps: Pick<IdeaRouteDeps, "store" | "ideaStore">,
  projectId: string,
  ideaId: string,
  stage: IdeaStage,
  rawInput: PatchIdeaStageInput
): Promise<{ meta: IdeaDocumentMeta; version: IdeaStageVersion<unknown> }> {
  const { store, ideaStore } = deps;
  const body = PatchIdeaStageBodySchema.parse(rawInput);
  const author = body.author || "user-manual";

  if (stage === "prose" || stage === "script") {
    const prev = await ideaStore.getStageVersion<IdeaTextStagePayload>(
      projectId,
      ideaId,
      stage
    );
    const outputText = body.outputText ?? body.text ?? prev?.data.outputText ?? "";
    const nextData: IdeaTextStagePayload = {
      inputSource: body.inputSource ?? prev?.data.inputSource ?? "paste",
      inputFilePath: body.inputFilePath ?? prev?.data.inputFilePath,
      inputDraftText: body.inputDraftText ?? prev?.data.inputDraftText ?? "",
      outputText,
      wordCount: outputText.replace(/\s+/g, "").length,
    };
    return ideaStore.saveNewStageVersion(projectId, ideaId, {
      stage,
      data: nextData,
      author,
      derivedFromStageVersion: prev?.derivedFromStageVersion,
      expectedIdeaRevision: body.expectedIdeaRevision,
      summary: body.summary || "手動編修",
      stageParamsPatch: body.stageParamsPatch,
    });
  }

  if (stage === "storyboard") {
    const prev = await ideaStore.getStageVersion<StoryboardPayload>(
      projectId,
      ideaId,
      "storyboard"
    );
    if (!prev) {
      throw new StudioError("NOT_FOUND", "尚未有分鏡表可編輯", 404);
    }
    const manifest = await store.getManifest(projectId);
    let nextData: StoryboardPayload = {
      ...prev.data,
      styleBible: { ...prev.data.styleBible },
      clips: prev.data.clips.map((c) => ({ ...c })),
      shots: prev.data.shots.map((s) => ({ ...s })),
    };

    const sp = body.storyboardPatch;
    let clipOrderChanged = false;

    if (sp?.styleBiblePatch) {
      nextData.styleBible = {
        ...nextData.styleBible,
        ...(sp.styleBiblePatch as Partial<StoryboardPayload["styleBible"]>),
      };
    }

    // 1. 新建 Clip（並可選擇立即將指定未鎖定鏡次移入新 Clip）
    if (sp?.addClip) {
      const ac = sp.addClip;
      const newClipId = allocateNextClipId(nextData.clips);
      const afterIdx = ac.afterClipId
        ? nextData.clips.findIndex((c) => c.clipId === ac.afterClipId)
        : -1;
      const templateClip =
        (afterIdx >= 0 ? nextData.clips[afterIdx] : nextData.clips[0]) ?? undefined;
      const engine = ac.engine ?? templateClip?.recommendedEngine ?? "happywan";
      const platform = ac.platform ?? templateClip?.recommendedPlatform ?? "renoise";
      const generationMode = ac.generationMode ?? templateClip?.generationMode ?? "R2V";

      const newClip: StoryboardClip = {
        clipId: newClipId,
        title: (ac.title || "").trim() || `新分段 ${newClipId}`,
        targetDurationSec: 10,
        recommendedEngine: engine,
        recommendedPlatform: platform,
        recommendedPresetId: mapEngineToPresetId(engine, platform, generationMode),
        generationMode,
        routeRationale: templateClip?.routeRationale || "",
        cutStyle: templateClip?.cutStyle || "硬切",
        genrePacing: templateClip?.genrePacing || "暗黑寫實懸疑，節奏遞進",
        shotIds: [],
      };

      if (afterIdx >= 0) {
        nextData.clips.splice(afterIdx + 1, 0, newClip);
      } else {
        nextData.clips.push(newClip);
      }

      if (ac.moveShotIds && ac.moveShotIds.length > 0) {
        for (const moveId of ac.moveShotIds) {
          const idx = nextData.shots.findIndex((s) => s.shotId === moveId);
          if (idx < 0) {
            throw new StudioError("NOT_FOUND", `找不到欲搬移的鏡次：${moveId}`, 404);
          }
          const cur = nextData.shots[idx];
          if (cur.approvalStatus === "approved_locked") {
            throw new StudioError(
              "VALIDATION_ERROR",
              `鏡次 ${cur.shotNumber} 已鎖定（🔒），請先解鎖再拆段或搬移至 ${newClipId}。`,
              400
            );
          }
          nextData.shots[idx] = {
            ...cur,
            clipId: newClipId,
            manualEdited: true,
            shotVersion: cur.shotVersion + 1,
          };
        }
        clipOrderChanged = true;
      }
    }

    // 2. 更新 Clip 屬性（引擎／平台／標題／模式）
    if (sp?.clipUpdates) {
      for (const cu of sp.clipUpdates) {
        const clip = nextData.clips.find((c) => c.clipId === cu.clipId);
        if (!clip) continue;
        if (cu.title !== undefined) clip.title = cu.title.trim() || clip.title;
        if (cu.recommendedEngine) clip.recommendedEngine = cu.recommendedEngine;
        if (cu.recommendedPlatform) clip.recommendedPlatform = cu.recommendedPlatform;
        if (cu.generationMode) clip.generationMode = cu.generationMode;
        clip.recommendedPresetId = mapEngineToPresetId(
          clip.recommendedEngine,
          clip.recommendedPlatform,
          clip.generationMode
        );
      }
    }

    // 3. 更新單鏡（含鎖定鏡硬保護與跨 Clip 搬移）
    if (sp?.shotUpdates) {
      for (const su of sp.shotUpdates) {
        const idx = nextData.shots.findIndex((s) => s.shotId === su.shotId);
        if (idx < 0) continue;
        const cur = nextData.shots[idx];
        const p = su.patch;
        const onlyApprovalToggle =
          Object.keys(p).length === 1 && "approvalStatus" in p;

        // 跨 Clip 搬移檢查：已鎖定鏡嚴禁搬移；目標 Clip 必須存在
        let nextClipId = cur.clipId;
        if (typeof p.clipId === "string" && p.clipId.trim().length > 0) {
          const requestedClipId = p.clipId.trim();
          if (requestedClipId !== cur.clipId) {
            if (cur.approvalStatus === "approved_locked") {
              throw new StudioError(
                "VALIDATION_ERROR",
                `鏡次 ${cur.shotNumber} 已鎖定（🔒），請先解鎖再搬移至 ${requestedClipId}。`,
                400
              );
            }
            if (!nextData.clips.some((c) => c.clipId === requestedClipId)) {
              throw new StudioError(
                "VALIDATION_ERROR",
                `找不到目標段落：${requestedClipId}`,
                400
              );
            }
            nextClipId = requestedClipId;
            clipOrderChanged = true;
          }
        }

        // 已鎖定鏡若非單純切換鎖定狀態且未同時解鎖，拒絕修改其他內容欄位
        const unlockingNow =
          p.approvalStatus === "draft" || p.approvalStatus === "needs_revision";
        if (cur.approvalStatus === "approved_locked" && !onlyApprovalToggle && !unlockingNow) {
          throw new StudioError(
            "VALIDATION_ERROR",
            `鏡次 ${cur.shotNumber} 已鎖定（🔒），請先解鎖再編輯內容。`,
            400
          );
        }

        const nextMove =
          typeof p.cameraMoveSummary === "string"
            ? p.cameraMoveSummary
            : cur.cameraMoveSummary;
        const explicitCam = CameraMotionTypeSchema.safeParse(p.cameraStyleId);
        const nextCamId = explicitCam.success
          ? explicitCam.data
          : typeof p.cameraMoveSummary === "string" &&
            p.cameraMoveSummary !== cur.cameraMoveSummary
          ? inferCameraStyleId(p.cameraMoveSummary, cur.cameraStyleId).cameraStyleId
          : cur.cameraStyleId;

        nextData.shots[idx] = {
          ...cur,
          clipId: nextClipId,
          ...(typeof p.approvalStatus === "string" &&
          ["draft", "needs_revision", "approved_locked"].includes(p.approvalStatus)
            ? {
                approvalStatus: p.approvalStatus as
                  | "draft"
                  | "needs_revision"
                  | "approved_locked",
              }
            : {}),
          ...(typeof p.durationSec === "number" && p.durationSec >= 0.5
            ? { durationSec: p.durationSec }
            : {}),
          ...(typeof p.shotSize === "string" ? { shotSize: p.shotSize } : {}),
          ...(nextCamId ? { cameraStyleId: nextCamId } : {}),
          cameraMoveSummary: nextMove,
          ...(typeof p.openingFrame === "string" ? { openingFrame: p.openingFrame } : {}),
          ...(typeof p.mainAction === "string" ? { mainAction: p.mainAction } : {}),
          ...(typeof p.endState === "string" ? { endState: p.endState } : {}),
          ...(typeof p.soundHint === "string" ? { soundHint: p.soundHint } : {}),
          ...(typeof p.transitionNote === "string"
            ? { transitionNote: p.transitionNote }
            : {}),
          ...(typeof p.lightingBurst === "string" ? { lightingBurst: p.lightingBurst } : {}),
          ...(Array.isArray(p.assetCodes)
            ? {
                assetCodes: p.assetCodes
                  .map((x) => String(x).trim().toUpperCase())
                  .filter(Boolean),
              }
            : {}),
          ...(Array.isArray(p.controlTags)
            ? { controlTags: p.controlTags.map((x) => String(x).trim()).filter(Boolean) }
            : {}),
          manualEdited: onlyApprovalToggle ? cur.manualEdited : true,
          shotVersion: onlyApprovalToggle ? cur.shotVersion : cur.shotVersion + 1,
        };
      }
    }

    // 4. 新增單鏡
    if (sp?.addShot) {
      const clip: StoryboardClip | undefined = nextData.clips.find(
        (c) => c.clipId === sp.addShot?.clipId
      );
      const targetClipId = clip?.clipId || nextData.clips[0]?.clipId || "CL01";
      const raw = (sp.addShot.shot ?? {}) as Record<string, unknown>;
      const rawMove = typeof raw.cameraMoveSummary === "string" ? raw.cameraMoveSummary : "緩推";
      const rawSize = typeof raw.shotSize === "string" ? raw.shotSize : "中景";
      const rawCam = CameraMotionTypeSchema.safeParse(raw.cameraStyleId);
      const newShot = {
        shotId: `sh_${randomUUID().slice(0, 6)}`,
        shotNumber: "SH99",
        clipId: targetClipId,
        approvalStatus: "draft" as const,
        startSec: 0,
        endSec: 3,
        durationSec: Math.max(0.5, Number(raw.durationSec) || 3),
        shotSize: rawSize,
        cameraStyleId: rawCam.success
          ? rawCam.data
          : inferCameraStyleId(`${rawMove} ${rawSize}`).cameraStyleId,
        cameraMoveSummary: rawMove,
        openingFrame: typeof raw.openingFrame === "string" ? raw.openingFrame : "",
        mainAction: typeof raw.mainAction === "string" ? raw.mainAction : "",
        endState: typeof raw.endState === "string" ? raw.endState : "",
        assetCodes: Array.isArray(raw.assetCodes)
          ? raw.assetCodes.map((x) => String(x).trim().toUpperCase()).filter(Boolean)
          : [],
        matchedAssets: [],
        riskFlags: [],
        aspectRatio: nextData.styleBible.aspectRatio,
        keyframes: [],
        dialogue: [],
        silentSpeakers: [],
        soundHint: typeof raw.soundHint === "string" ? raw.soundHint : "",
        controlTags: [],
        transitionNote: "硬切",
        manualEdited: true,
        shotVersion: 1,
      };
      if (sp.addShot.afterShotId) {
        const idx = nextData.shots.findIndex((s) => s.shotId === sp.addShot?.afterShotId);
        if (idx >= 0) nextData.shots.splice(idx + 1, 0, newShot);
        else nextData.shots.push(newShot);
      } else {
        nextData.shots.push(newShot);
      }
      clipOrderChanged = true;
    }

    // 5. 刪除單鏡（已鎖定鏡嚴禁刪除）
    if (sp?.deleteShotId) {
      const target = nextData.shots.find((s) => s.shotId === sp.deleteShotId);
      if (target?.approvalStatus === "approved_locked") {
        throw new StudioError(
          "VALIDATION_ERROR",
          `鏡次 ${target.shotNumber} 已鎖定，請先解鎖再刪除。`,
          400
        );
      }
      nextData.shots = nextData.shots.filter((s) => s.shotId !== sp.deleteShotId);
    }

    // 6. 刪除空 Clip（僅允許在 clips.length > 1 且該 Clip 內 0 鏡時刪除）
    if (sp?.deleteClipId) {
      const delId = sp.deleteClipId.trim();
      const targetClip = nextData.clips.find((c) => c.clipId === delId);
      if (!targetClip) {
        throw new StudioError("NOT_FOUND", `找不到要刪除的 Clip：${delId}`, 404);
      }
      if (nextData.clips.length <= 1) {
        throw new StudioError(
          "VALIDATION_ERROR",
          "至少須保留一個 Clip 段落，無法刪除最後一段。",
          400
        );
      }
      const remainingShots = nextData.shots.filter((s) => s.clipId === delId);
      if (remainingShots.length > 0) {
        throw new StudioError(
          "VALIDATION_ERROR",
          `段落 ${delId} 尚有 ${remainingShots.length} 顆分鏡，請先移出或刪除鏡次後再移除空段。`,
          400
        );
      }
      nextData.clips = nextData.clips.filter((c) => c.clipId !== delId);
    }

    if (clipOrderChanged) {
      nextData.shots = reorderShotsByClipOrder(nextData.clips, nextData.shots);
    }

    nextData = rehydrateStoryboard(nextData, manifest);
    return ideaStore.saveNewStageVersion(projectId, ideaId, {
      stage: "storyboard",
      data: nextData,
      author,
      derivedFromStageVersion: prev.derivedFromStageVersion,
      expectedIdeaRevision: body.expectedIdeaRevision,
      summary: body.summary || "手動編修分鏡",
      stageParamsPatch: body.stageParamsPatch,
    });
  }

  // Stage 4: 手動微調提示詞並即時重跑 0-Token Static Linter（保留歷史，絕不死鎖）
  const prevPrompts = await ideaStore.getStageVersion<PromptPackPayload>(
    projectId,
    ideaId,
    "prompts"
  );
  if (!prevPrompts || !body.promptEdit) {
    throw new StudioError("VALIDATION_ERROR", "請提供 promptEdit 與既有提示詞版本", 400);
  }
  const sbVer = await ideaStore.getStageVersion<StoryboardPayload>(
    projectId,
    ideaId,
    "storyboard"
  );
  const nextClips = prevPrompts.data.clips.map((c) => {
    if (c.clipId !== body.promptEdit?.clipId) return c;
    const edited = body.promptEdit.compiledPrompt;
    const lint = lintCompiledClipPrompt({
      compiledPrompt: edited,
      durationSec: c.durationSec,
      engine: c.engine,
      platform: c.platform,
      canvasBindings: c.canvasBindings,
      missingAssetCodes: c.missingAssetCodes,
      burstAccents: sbVer?.data.styleBible.colorPalette.burstAccents,
    });
    return {
      ...c,
      compiledPrompt: edited,
      verbatimLocked: true,
      manuallyEdited: true,
      templatePromptOutOfSync: true,
      contentSha256: createHash("sha256").update(edited, "utf8").digest("hex"),
      charCount: lint.charCount,
      hardBlockers: lint.hardBlockers,
      softWarnings: lint.softWarnings,
      compiledAt: new Date().toISOString(),
    };
  });

  return ideaStore.saveNewStageVersion(projectId, ideaId, {
    stage: "prompts",
    data: PromptPackPayloadSchema.parse({
      sourceStoryboardVersion: prevPrompts.data.sourceStoryboardVersion,
      clips: nextClips,
    }),
    author,
    derivedFromStageVersion: prevPrompts.derivedFromStageVersion,
    expectedIdeaRevision: body.expectedIdeaRevision,
    stageParamsPatch: body.stageParamsPatch,
    summary: body.summary || `手動微調 ${body.promptEdit.clipId} 提示詞`,
  });
}

export interface ExportIdeaPromptsToCanvasInput {
  projectId: string;
  ideaId: string;
  expectedRevision: number;
  episodeId?: string;
  clipIds: string[];
  updatedBy?: string;
}

export interface ExportIdeaPromptsToCanvasResult {
  canvas: CanvasState;
  episodeId: string;
  revision: number;
  exportedClipIds: string[];
  createdNodeIds: string[];
  createdEdgeIds: string[];
}

/**
 * 將 Stage 4 完整提示詞以單向不可變快照展開為畫布節點鏈（嚴格零扣費、原樣透傳，供 REST 與 MCP 共用）
 */
export async function exportIdeaPromptsToCanvas(
  deps: Pick<IdeaRouteDeps, "store" | "ideaStore">,
  input: ExportIdeaPromptsToCanvasInput
): Promise<ExportIdeaPromptsToCanvasResult> {
  const { store, ideaStore } = deps;
  const { projectId, ideaId } = input;
  const ideaMetaForEp = await ideaStore.getIdeaMeta(projectId, ideaId);
  const targetEp = store.normalizeEpisodeId(input.episodeId ?? ideaMetaForEp.episodeId);

  const [ideaMeta, promptsVer, sbVer, canvas, manifest, presetsFile, styleLib] =
    await Promise.all([
      Promise.resolve(ideaMetaForEp),
      ideaStore.getStageVersion<PromptPackPayload>(projectId, ideaId, "prompts"),
      ideaStore.getStageVersion<StoryboardPayload>(projectId, ideaId, "storyboard"),
      store.getCanvas(projectId, targetEp),
      store.getManifest(projectId),
      store.loadPresets(),
      store.loadStyleLibrary().catch(() => null),
    ]);

  if (!promptsVer) {
    throw new StudioError("NOT_FOUND", "尚未生成完整提示詞，無法展開至畫布", 404);
  }

  const selectedSet = new Set(input.clipIds);
  const targetClips = promptsVer.data.clips.filter((c) => selectedSet.has(c.clipId));
  if (targetClips.length === 0) {
    throw new StudioError("VALIDATION_ERROR", "未選取任何有效的 Clip", 400);
  }

  // Hard Blocker 阻擋（嚴防未展開槽位或缺少 @material 直接送畫布）
  const blocked = targetClips.filter((c) => c.hardBlockers.length > 0);
  if (blocked.length > 0) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `以下段落存在硬阻擋項目，請先修復或補齊素材再展開至畫布：${blocked
        .map((b) => `${b.clipId}(${b.hardBlockers[0].message})`)
        .join("；")}`,
      400
    );
  }

  const maxY = canvas.nodes.reduce((acc, n) => Math.max(acc, n.position.y), -320);
  let nextRowY = canvas.nodes.length === 0 ? 80 : maxY + 340;
  const suffix = randomUUID().slice(0, 5);

  // 既有畫布資產節點查表（優先複用，不重複鋪滿地 AssetNode）
  const existingAssetNodeByCode = new Map<string, string>();
  const existingAssetNodeByMatId = new Map<string, string>();
  for (const n of canvas.nodes) {
    if (n.type !== "asset") continue;
    if (n.data.assetCode) {
      existingAssetNodeByCode.set(n.data.assetCode.toUpperCase(), n.id);
    }
    if (n.data.externalRefs?.renoiseMaterialId) {
      existingAssetNodeByMatId.set(n.data.externalRefs.renoiseMaterialId, n.id);
    }
  }

  const manifestByCode = new Map(
    manifest.assets
      .filter((a) => a.assetCode || a.label.match(/^([A-Z]\d+)/i))
      .map((a) => [
        (a.assetCode || a.label.match(/^([A-Z]\d+)/i)?.[1] || "").toUpperCase(),
        a,
      ])
  );

  const newNodes: CanvasNode[] = [];
  const newEdges: CanvasEdge[] = [];
  const epPrefix = (ideaMeta.stageParams.episodeLabel || ideaMeta.title).slice(0, 14);
  const verTag = `v${promptsVer.version}`;

  targetClips.forEach((clip) => {
    const rowY = nextRowY;
    const preset = presetsFile.presets.find((p) => p.id === clip.presetId);
    const provider: "venice" | "renoise" =
      clip.platform === "renoise" ? "renoise" : "venice";
    const legalDuration = pickNearestDuration(
      clip.durationSec,
      preset?.supportedDurations
    );

    const originMeta = {
      ideaId,
      ideaTitle: ideaMeta.title,
      clipId: clip.clipId,
      promptVersion: promptsVer.version,
      promptSha256: clip.contentSha256,
    };

    const titleBadge = `${epPrefix} · ${clip.clipId} (${verTag})`;
    const promptNodeId = `node_idea_prm_${clip.clipId.toLowerCase()}_${suffix}`;
    const videoNodeId = `node_idea_vid_${clip.clipId.toLowerCase()}_${suffix}`;
    const resultNodeId = `node_idea_res_${clip.clipId.toLowerCase()}_${suffix}`;

    const engineTag =
      clip.compiledByEngine === "openai_compatible"
        ? "AI 編導"
        : clip.compiledByEngine === "hermes"
        ? "Hermes"
        : "AGY";

    // 1. PromptNode：100% 原樣文字透傳（絕不改寫！）
    const promptNode: Extract<CanvasNode, { type: "prompt" }> = {
      id: promptNodeId,
      type: "prompt",
      position: { x: 420, y: rowY },
      data: {
        label: `${titleBadge} 提示詞`,
        content: clip.compiledPrompt,
        sourceTag: `想法演變·${engineTag}`,
        durationHintSec: clip.durationSec,
        history: [],
        originMeta,
      },
    };
    newNodes.push(promptNode);

    // 1.5 自動為本段每顆分鏡展開 06·CAM 運鏡基準卡並連入 PromptNode.camera_ref（純視覺參考，生片絕不重複塞詞）
    const clipSbShots = sbVer?.data.shots.filter((s) => s.clipId === clip.clipId) ?? [];
    const camCards =
      clip.shotCameraBindings && clip.shotCameraBindings.length > 0
        ? buildCameraNodesFromBindings(clip.shotCameraBindings, promptNode, styleLib, {
            idSuffix: `${clip.clipId.toLowerCase()}_${suffix}`,
            x: 60,
            startY: rowY,
            stepY: 256,
          })
        : clipSbShots.length > 0
        ? buildCameraNodesFromBindings(
            buildShotCameraBindingsFromShots(clipSbShots, styleLib),
            promptNode,
            styleLib,
            {
              idSuffix: `${clip.clipId.toLowerCase()}_${suffix}`,
              x: 60,
              startY: rowY,
              stepY: 256,
            }
          )
        : buildCameraNodesForPrompt(promptNode, styleLib, {
            idSuffix: `${clip.clipId.toLowerCase()}_${suffix}`,
            x: 60,
            startY: rowY,
            stepY: 256,
          });
    newNodes.push(...camCards.nodes);
    newEdges.push(...camCards.edges);

    // 2. VideoGenNode：嚴守 480p 試水鎖與各引擎互斥參數規則
    const params: Record<string, unknown> = {
      ...(preset?.defaults ?? {}),
      duration: legalDuration,
      resolution: "480p",
      audio: true,
    };
    if (clip.generationMode === "I2V" || clip.generationMode === "I2V_DUAL_FRAME") {
      if (preset?.rules?.frameModeOmitsRatio || preset?.rules?.omitAspectRatio) {
        delete params.aspect_ratio;
      }
    } else {
      params.aspect_ratio = clip.aspectRatio;
    }
    if (preset?.rules?.forbidOmniReferenceTaskType) {
      delete params.omni_reference_task_type;
    } else if (preset?.rules?.requireOmniReferenceTaskType) {
      params.omni_reference_task_type = preset.rules.requireOmniReferenceTaskType;
    }

    newNodes.push({
      id: videoNodeId,
      type: "video_gen",
      position: { x: 780, y: rowY },
      data: {
        label: `${titleBadge} ${clip.title}`,
        provider,
        presetId: clip.presetId,
        params,
        originMeta,
      },
    });

    // 3. ResultNode
    newNodes.push({
      id: resultNodeId,
      type: "result",
      position: { x: 1140, y: rowY },
      data: {
        label: `${titleBadge} 版本櫃`,
        selectedTakeId: null,
        takes: [],
        originMeta,
      },
    });

    newEdges.push(
      {
        id: `edge_idea_pv_${clip.clipId}_${suffix}`,
        source: promptNodeId,
        target: videoNodeId,
        targetHandle: "prompt",
      },
      {
        id: `edge_idea_vr_${clip.clipId}_${suffix}`,
        source: videoNodeId,
        target: resultNodeId,
        targetHandle: "takes_in",
      }
    );

    // 4. 依 canvasBindings 精確順序連線 AssetNode（優先複用畫布既有節點，新資產放在運鏡卡下方避免重疊）
    const assetStartY = rowY + camCards.nodes.length * 256 + (camCards.nodes.length > 0 ? 28 : 0);
    let newAssetCount = 0;
    clip.canvasBindings.forEach((b, bIdx) => {
      const codeUpper = b.assetCode.toUpperCase();
      let assetNodeId =
        (b.renoiseMaterialId
          ? existingAssetNodeByMatId.get(b.renoiseMaterialId)
          : undefined) || existingAssetNodeByCode.get(codeUpper);

      if (!assetNodeId) {
        assetNodeId = `node_idea_ast_${codeUpper.toLowerCase()}_${suffix}`;
        const mAsset = manifestByCode.get(codeUpper);
        const mediaType =
          b.handle === "ref_audios"
            ? "audio"
            : b.handle === "ref_videos"
            ? "video"
            : "image";
        newNodes.push({
          id: assetNodeId,
          type: "asset",
          position: { x: 60, y: assetStartY + newAssetCount * 240 },
          data: {
            label: mAsset ? mAsset.label : `${codeUpper} [待補素材]`,
            assetId: mAsset?.assetId,
            assetRole:
              b.role === "character" ||
              b.role === "scene" ||
              b.role === "prop" ||
              b.role === "audio" ||
              b.role === "reference_video"
                ? b.role
                : "other",
            assetCode: codeUpper,
            mediaType,
            filePath: mAsset?.absolutePath || "",
            httpUrl: mAsset?.httpUrl || undefined,
            externalRefs: b.renoiseMaterialId
              ? { renoiseMaterialId: b.renoiseMaterialId }
              : mAsset?.externalRefs,
          },
        });
        newAssetCount++;
        existingAssetNodeByCode.set(codeUpper, assetNodeId);
        if (b.renoiseMaterialId) {
          existingAssetNodeByMatId.set(b.renoiseMaterialId, assetNodeId);
        }
      }

      newEdges.push({
        id: `edge_idea_av_${clip.clipId}_${codeUpper}_${bIdx}_${suffix}`,
        source: assetNodeId,
        target: videoNodeId,
        targetHandle: b.handle,
        data: { order: b.bindOrder },
      });
    });

    const rowHeight = Math.max(
      360,
      camCards.nodes.length * 256 +
        (camCards.nodes.length > 0 ? 28 : 0) +
        newAssetCount * 240 +
        120
    );
    nextRowY += rowHeight;
  });

  const patched = await store.patchCanvas(
    projectId,
    {
      expectedRevision: input.expectedRevision,
      episodeId: targetEp,
      updatedBy: input.updatedBy || "idea-evolution-export",
      upsertNodes: newNodes,
      upsertEdges: newEdges,
    },
    targetEp
  );

  return {
    canvas: patched.canvas,
    episodeId: targetEp,
    revision: patched.canvas.revision,
    exportedClipIds: targetClips.map((c) => c.clipId),
    createdNodeIds: newNodes.map((n) => n.id),
    createdEdgeIds: newEdges.map((e) => e.id),
  };
}

export async function registerIdeaRoutes(
  app: FastifyInstance,
  deps: IdeaRouteDeps
): Promise<void> {
  const { store, ideaStore, agentRunManager } = deps;

  // === 1. 雙引擎零 LLM 狀態探測 ===
  app.get<{ Querystring: { refresh?: string } }>("/api/agents/status", async (req) => {
    const agents = await agentRunManager.getAgentsStatus(req.query.refresh === "true");
    return { agents };
  });

  // === 2. 唯讀列出與讀取專案 03_劇本與分鏡交接單/ 及白名單世界觀活文檔 ===
  app.get<{ Params: { id: string } }>("/api/projects/:id/scripts-files", async (req) => {
    const files = await ideaStore.listScriptsFiles(req.params.id);
    return { files };
  });

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/api/projects/:id/scripts-files/content",
    async (req) => {
      return ideaStore.readScriptFileContent(req.params.id, req.query.path || "");
    }
  );

  // === 3. 演變單 CRUD 與版本讀取 ===
  app.get<{ Params: { id: string } }>("/api/projects/:id/ideas", async (req) => {
    const ideas = await ideaStore.listIdeas(req.params.id);
    return { ideas };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/ideas", async (req, reply) => {
    const BodySchema = z.object({
      title: z.string().min(1, "請輸入演變單標題"),
      episodeId: z.string().optional(),
      stageParams: IdeaStageParamsSchema.optional(),
    });
    const body = BodySchema.parse(req.body);
    const meta = await ideaStore.createIdea(req.params.id, body);
    return reply.code(201).send({ meta });
  });

  app.get<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId",
    async (req) => {
      return ideaStore.getFullIdeaBundle(req.params.id, req.params.ideaId);
    }
  );

  app.get<{ Params: { id: string; ideaId: string; stage: string; ver: string } }>(
    "/api/projects/:id/ideas/:ideaId/stages/:stage/versions/:ver",
    async (req) => {
      const stage = IdeaStageSchema.parse(req.params.stage);
      const ver = Number.parseInt(req.params.ver, 10);
      if (!Number.isFinite(ver) || ver < 1) {
        throw new StudioError("VALIDATION_ERROR", "無效的版本編號", 400);
      }
      const data = await ideaStore.getStageVersion(req.params.id, req.params.ideaId, stage, ver);
      if (!data) {
        throw new StudioError("NOT_FOUND", `找不到 ${stage} v${ver}`, 404);
      }
      return { version: data };
    }
  );

  // === 4. 手動編輯階段（含分鏡原地編輯、鎖定鏡 🔒、跨 Clip 搬移拆段、Clip 引擎覆寫、提示詞手改自動重跑 Linter）===
  app.patch<{ Params: { id: string; ideaId: string; stage: string } }>(
    "/api/projects/:id/ideas/:ideaId/stages/:stage",
    async (req) => {
      const stage = IdeaStageSchema.parse(req.params.stage);
      const body = PatchIdeaStageBodySchema.parse(req.body);
      return patchIdeaStageCore(
        { store, ideaStore },
        req.params.id,
        req.params.ideaId,
        stage,
        body
      );
    }
  );

  // === 5. 雙引擎派工（Hermes / AGY）、取消與重試 ===
  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/runs",
    async (req, reply) => {
      const BodySchema = z.object({
        stage: IdeaStageSchema,
        kind: z.enum(["generate", "revise_storyboard", "compile_prompts"]).optional(),
        engine: AgentEngineIdSchema,
        model: z.string().optional(),
        profile: z.string().optional(),
        inputSource: z.enum(["upstream", "paste", "file"]).optional(),
        inputFilePath: z.string().optional(),
        inputText: z.string().optional(),
        stageParams: IdeaStageParamsSchema.optional(),
        globalComment: z.string().optional(),
        shotComments: z.record(z.string(), z.string()).optional(),
        allowAdjacent: z.boolean().optional(),
        clipIds: z.array(z.string()).optional(),
        targetPlatformOverride: z.enum(["auto", "renoise", "venice"]).optional(),
      });
      const body = BodySchema.parse(req.body);
      const run = await agentRunManager.submitRun(req.params.id, req.params.ideaId, body);
      return reply.code(202).send({ run });
    }
  );

  app.get<{ Params: { id: string; ideaId: string; runId: string } }>(
    "/api/projects/:id/ideas/:ideaId/runs/:runId",
    async (req) => {
      const run = await ideaStore.getRun(req.params.id, req.params.ideaId, req.params.runId);
      return { run };
    }
  );

  app.post<{ Params: { id: string; ideaId: string; runId: string } }>(
    "/api/projects/:id/ideas/:ideaId/runs/:runId/cancel",
    async (req) => {
      const run = await agentRunManager.cancelRun(
        req.params.id,
        req.params.ideaId,
        req.params.runId
      );
      return { run };
    }
  );

  app.post<{ Params: { id: string; ideaId: string; runId: string } }>(
    "/api/projects/:id/ideas/:ideaId/runs/:runId/retry",
    async (req, reply) => {
      const BodySchema = z
        .object({
          overrideEngine: AgentEngineIdSchema.optional(),
          overrideModel: z.string().optional(),
          overrideProfile: z.string().optional(),
          clipIds: z.array(z.string()).optional(),
        })
        .default({});
      const body = BodySchema.parse(req.body ?? {});
      const run = await agentRunManager.retryRun(
        req.params.id,
        req.params.ideaId,
        req.params.runId,
        body
      );
      return reply.code(202).send({ run });
    }
  );

  // === 6. 分鏡修訂提案採納（3-Way 合併衝突偵測）與退回 ===
  app.post<{ Params: { id: string; ideaId: string; proposalId: string } }>(
    "/api/projects/:id/ideas/:ideaId/proposals/:proposalId/apply",
    async (req) => {
      const BodySchema = z.object({
        expectedIdeaRevision: z.number().int().min(1),
        acceptedTargetIndices: z.array(z.number().int().min(0)).default([]),
        acceptedAdjacentIndices: z.array(z.number().int().min(0)).default([]),
        forceOverwriteShotIds: z.array(z.string()).optional(),
      });
      const body = BodySchema.parse(req.body);
      const { id: projectId, ideaId, proposalId } = req.params;

      const proposal = await ideaStore.getProposal(projectId, ideaId, proposalId);
      if (proposal.status !== "pending") {
        throw new StudioError("VALIDATION_ERROR", `提案 ${proposalId} 已處理過 (${proposal.status})`, 400);
      }
      const sbVer = await ideaStore.getStageVersion<StoryboardPayload>(
        projectId,
        ideaId,
        "storyboard"
      );
      if (!sbVer) {
        throw new StudioError("NOT_FOUND", "找不到現行分鏡版本", 404);
      }
      const manifest = await store.getManifest(projectId);

      const merged = applyRevisionProposalToStoryboard(
        sbVer.data,
        proposal,
        {
          acceptedTargetIndices: body.acceptedTargetIndices,
          acceptedAdjacentIndices: body.acceptedAdjacentIndices,
          forceOverwriteShotIds: body.forceOverwriteShotIds,
        },
        manifest
      );

      const saved = await ideaStore.saveNewStageVersion(projectId, ideaId, {
        stage: "storyboard",
        data: merged,
        author: `${proposal.engine}-revision`,
        engine: proposal.engine,
        modelUsed: proposal.modelUsed,
        derivedFromStageVersion: sbVer.derivedFromStageVersion,
        loadedSkills: proposal.loadedSkills,
        contextWarnings: proposal.contextWarnings,
        expectedIdeaRevision: body.expectedIdeaRevision,
        clearPendingProposal: true,
        summary: `採納 ${proposal.engine.toUpperCase()} 點評修訂（${body.acceptedTargetIndices.length + body.acceptedAdjacentIndices.length} 項）`,
      });

      await ideaStore.saveProposal(projectId, ideaId, {
        ...proposal,
        status: "applied",
      });

      return saved;
    }
  );

  app.post<{ Params: { id: string; ideaId: string; proposalId: string } }>(
    "/api/projects/:id/ideas/:ideaId/proposals/:proposalId/reject",
    async (req) => {
      const { id: projectId, ideaId, proposalId } = req.params;
      const proposal = await ideaStore.getProposal(projectId, ideaId, proposalId);
      await ideaStore.saveProposal(projectId, ideaId, {
        ...proposal,
        status: "rejected",
      });
      const meta = await ideaStore.updateIdeaMeta(projectId, ideaId, (cur) => ({
        ...cur,
        pendingProposalId: cur.pendingProposalId === proposalId ? null : cur.pendingProposalId,
      }));
      return { meta, rejected: true };
    }
  );

  // === 7. Stage 4 Soft Warning 導演覆核放行 ＋ 0-Token 同引擎重綁 ===
  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/prompts/override-warnings",
    async (req) => {
      const BodySchema = z.object({
        expectedIdeaRevision: z.number().int().min(1),
        clipId: z.string().min(1),
        warningCodes: z.array(z.string().min(1)).min(1),
        note: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      const { id: projectId, ideaId } = req.params;
      const prev = await ideaStore.getStageVersion<PromptPackPayload>(
        projectId,
        ideaId,
        "prompts"
      );
      if (!prev) throw new StudioError("NOT_FOUND", "尚未生成完整提示詞", 404);

      const now = new Date().toISOString();
      const nextClips = prev.data.clips.map((c) => {
        if (c.clipId !== body.clipId) return c;
        const existingCodes = new Set(c.overriddenWarnings.map((o) => o.code));
        const additions = body.warningCodes
          .filter((code) => !existingCodes.has(code))
          .map((code) => ({
            code,
            overriddenAt: now,
            overriddenBy: "director",
            note: body.note,
          }));
        return {
          ...c,
          overriddenWarnings: [...c.overriddenWarnings, ...additions],
        };
      });

      return ideaStore.saveNewStageVersion(projectId, ideaId, {
        stage: "prompts",
        data: PromptPackPayloadSchema.parse({
          sourceStoryboardVersion: prev.data.sourceStoryboardVersion,
          clips: nextClips,
        }),
        author: "director-override",
        derivedFromStageVersion: prev.derivedFromStageVersion,
        expectedIdeaRevision: body.expectedIdeaRevision,
        summary: `導演覆核放行 ${body.clipId} 軟警告 (${body.warningCodes.join(",")})`,
      });
    }
  );

  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/prompts/rebind",
    async (req) => {
      const BodySchema = z.object({
        expectedIdeaRevision: z.number().int().min(1),
        clipId: z.string().min(1),
        targetPlatform: IdeaPlatformSchema,
        targetEngine: IdeaVideoEngineSchema.optional(),
      });
      const body = BodySchema.parse(req.body);
      const { id: projectId, ideaId } = req.params;
      const prev = await ideaStore.getStageVersion<PromptPackPayload>(
        projectId,
        ideaId,
        "prompts"
      );
      if (!prev) throw new StudioError("NOT_FOUND", "尚未生成完整提示詞", 404);
      const sbVer = await ideaStore.getStageVersion<StoryboardPayload>(
        projectId,
        ideaId,
        "storyboard"
      );
      const manifest = await store.getManifest(projectId);

      let foundClip = false;
      const nextClips = prev.data.clips.map((c) => {
        if (c.clipId !== body.clipId) return c;
        foundClip = true;
        return rebindCompiledClipSameEngine(
          c,
          body.targetPlatform,
          body.targetEngine,
          manifest,
          sbVer?.data.styleBible.colorPalette.burstAccents
        );
      });
      if (!foundClip) {
        throw new StudioError("NOT_FOUND", `找不到 Clip：${body.clipId}`, 404);
      }

      return ideaStore.saveNewStageVersion(projectId, ideaId, {
        stage: "prompts",
        data: PromptPackPayloadSchema.parse({
          sourceStoryboardVersion: prev.data.sourceStoryboardVersion,
          clips: nextClips,
        }),
        author: "zero-token-rebind",
        derivedFromStageVersion: prev.derivedFromStageVersion,
        expectedIdeaRevision: body.expectedIdeaRevision,
        summary: `0-Token 重綁 ${body.clipId} → ${body.targetPlatform}`,
      });
    }
  );

  // === 8. 畫布血統同步狀態查詢 ＋ 防重複單向不可變快照展開畫布（嚴格零扣費）===
  app.get<{
    Params: { id: string; ideaId: string };
    Querystring: { episodeId?: string };
  }>(
    "/api/projects/:id/ideas/:ideaId/canvas-sync-status",
    async (req) => {
      const { id: projectId, ideaId } = req.params;
      const promptsVer = await ideaStore.getStageVersion<PromptPackPayload>(
        projectId,
        ideaId,
        "prompts"
      );
      if (!promptsVer) {
        return { promptVersion: 0, clips: [] as CanvasSyncClipStatus[] };
      }
      const ep = store.normalizeEpisodeId(req.query.episodeId);
      const canvas = await store.getCanvas(projectId, ep);

      const clips: CanvasSyncClipStatus[] = promptsVer.data.clips.map((clip) => {
        const matchedNodes = canvas.nodes.filter((n) => {
          if (
            n.type !== "prompt" &&
            n.type !== "camera_motion" &&
            n.type !== "video_gen" &&
            n.type !== "result"
          ) {
            return false;
          }
          const om = n.data.originMeta;
          return om?.ideaId === ideaId && om?.clipId === clip.clipId;
        });

        let maxExportedVer = 0;
        let sameSha = false;
        const primaryNodes = matchedNodes.filter(
          (n) => n.type === "prompt" || n.type === "video_gen"
        );
        for (const n of primaryNodes) {
          if (n.type === "prompt" || n.type === "video_gen") {
            const om = n.data.originMeta;
            if (om && om.promptVersion > maxExportedVer) {
              maxExportedVer = om.promptVersion;
            }
            if (om?.promptSha256 && om.promptSha256 === clip.contentSha256) {
              sameSha = true;
            }
          }
        }

        const hasPrimaryNode = primaryNodes.length > 0;
        const syncState: CanvasSyncClipStatus["syncState"] =
          !hasPrimaryNode
            ? "not_exported"
            : sameSha || maxExportedVer >= promptsVer.version
            ? "up_to_date"
            : "outdated_on_canvas";

        return {
          clipId: clip.clipId,
          title: clip.title,
          currentPromptVersion: promptsVer.version,
          currentPromptSha256: clip.contentSha256,
          syncState,
          exportedPromptVersion: maxExportedVer || undefined,
          existingNodeIds: matchedNodes.map((n) => n.id),
        };
      });

      return { promptVersion: promptsVer.version, clips };
    }
  );

  app.post<{ Params: { id: string; ideaId: string } }>(
    "/api/projects/:id/ideas/:ideaId/prompts/to-canvas",
    async (req) => {
      const BodySchema = z.object({
        expectedRevision: z.number().int().min(1),
        episodeId: z.string().optional(),
        clipIds: z.array(z.string().min(1)).min(1),
        updatedBy: z.string().optional(),
      });
      const body = BodySchema.parse(req.body);
      return exportIdeaPromptsToCanvas(
        { store, ideaStore },
        {
          projectId: req.params.id,
          ideaId: req.params.ideaId,
          expectedRevision: body.expectedRevision,
          episodeId: body.episodeId,
          clipIds: body.clipIds,
          updatedBy: body.updatedBy,
        }
      );
    }
  );
}
