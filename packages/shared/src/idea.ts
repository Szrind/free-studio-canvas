import { z } from "zod";
import { ImageAspectRatioSchema, ShotKeyframeTakeSchema } from "./production.js";
import { CameraMotionTypeSchema } from "./style.js";

export const IdeaStageSchema = z.enum(["prose", "script", "storyboard", "prompts"]);
export type IdeaStage = z.infer<typeof IdeaStageSchema>;

export const AgentEngineIdSchema = z.enum(["openai_compatible", "hermes", "agy"]);
export type AgentEngineId = z.infer<typeof AgentEngineIdSchema>;

export const AgentHealthStatusSchema = z.enum([
  "online",
  "busy",
  "degraded",
  "offline",
]);
export type AgentHealthStatus = z.infer<typeof AgentHealthStatusSchema>;

export const IdeaVideoEngineSchema = z.enum([
  "happywan",
  "seedance_2_5_flash",
  "seedance_2_5_std",
  "wan_3_0",
]);
export type IdeaVideoEngine = z.infer<typeof IdeaVideoEngineSchema>;

export const IdeaPlatformSchema = z.enum(["renoise", "venice"]);
export type IdeaPlatform = z.infer<typeof IdeaPlatformSchema>;

export const IdeaGenerationModeSchema = z.enum([
  "R2V",
  "I2V",
  "I2V_DUAL_FRAME",
  "EDIT",
  "EXTEND",
]);
export type IdeaGenerationMode = z.infer<typeof IdeaGenerationModeSchema>;

export const ShotApprovalStatusSchema = z.enum([
  "draft",
  "needs_revision",
  "approved_locked",
]);
export type ShotApprovalStatus = z.infer<typeof ShotApprovalStatusSchema>;

export const IDEA_STAGE_CHAR_LIMITS = {
  prose: { soft: 3000, hard: 10000 },
  script: { soft: 4000, hard: 15000 },
  storyboard: { soft: 4000, hard: 15000 },
} as const;

export const LoadedSkillMetaSchema = z.object({
  id: z.string(),
  versionLabel: z.string(),
  sha256Short: z.string(),
  referencesLoaded: z.array(z.string()).default([]),
});
export type LoadedSkillMeta = z.infer<typeof LoadedSkillMetaSchema>;

export const IdeaStageParamsSchema = z
  .object({
    // Stage 1: 草稿轉正文（純可選欄位，不含 .default() 以免 Zod 4 partial 局部更新時重置既有參數）
    episodeLabel: z.string(),
    targetDurationSec: z.number().int().min(15).max(300),
    genreTone: z.string(),
    isFirstEpisode: z.boolean(),
    directorFilter: z.string(),
    selectedAssetCodes: z.array(z.string()),
    includeWorldBible: z.boolean(),
    // Stage 2: 正文轉劇本
    aspectRatio: ImageAspectRatioSchema,
    chunkStrategy: z.enum(["long_25_32s", "short_10_15s"]),
    compressionCarrier: z.enum(["physical_evidence", "vo_flashback"]),
    budgetSec: z.number().int().min(15).max(300),
    // Stage 3: 劇本轉分鏡
    defaultPlatform: IdeaPlatformSchema,
    defaultEngine: z.enum([
      "happywan_auto",
      "happywan",
      "seedance_2_5_flash",
      "wan_3_0",
    ]),
    filmStock: z.string(),
    // Stage 4: 完整提示詞
    targetPlatformOverride: z.enum(["auto", "renoise", "venice"]),
  })
  .partial();
export type IdeaStageParams = z.infer<typeof IdeaStageParamsSchema>;

// === Stage 1 & 2 文字內容 ===
export const IdeaTextStagePayloadSchema = z.object({
  inputSource: z.enum(["upstream", "paste", "file"]).default("paste"),
  inputFilePath: z.string().optional(),
  inputDraftText: z.string().default(""),
  outputText: z.string().default(""),
  wordCount: z.number().int().nonnegative().default(0),
  notes: z.string().optional(),
});
export type IdeaTextStagePayload = z.infer<typeof IdeaTextStagePayloadSchema>;

// === Stage 3 視覺聖經 + Clip + Shot ===
export const IdeaStyleBibleSchema = z.object({
  aspectRatio: ImageAspectRatioSchema.default("21:9"),
  filmStock: z.string().default("Kodak Vision3 500T"),
  lightingDirection: z.string().default(""),
  colorPalette: z
    .object({
      primary65: z.string().default(""),
      secondary25: z.string().default(""),
      baseAccent10: z.string().default(""),
      burstAccents: z
        .array(
          z.object({
            shotId: z.string(),
            colorDesc: z.string(),
          })
        )
        .default([]),
    })
    .prefault({}),
  spatialAnchors: z
    .object({
      left: z.string().default(""),
      center: z.string().default(""),
      right: z.string().default(""),
      axisRule: z.string().default(""),
    })
    .prefault({}),
  blockingSummary: z.string().optional(),
  stateMonotonicAxis: z.string().default(""),
  audioBaseline: z
    .string()
    .default("無配樂；暗夜環境守平緩冷風輕拂細碎沙沙聲"),
});
export type IdeaStyleBible = z.infer<typeof IdeaStyleBibleSchema>;

export const ShotMatchedAssetSchema = z.object({
  assetCode: z.string(),
  role: z
    .enum(["character", "scene", "prop", "audio", "reference_video", "other"])
    .default("other"),
  label: z.string(),
  renoiseMaterialId: z.string().optional(),
  localAssetId: z.string().optional(),
  filePath: z.string().optional(),
  httpUrl: z.string().optional(),
  bindStatus: z.enum([
    "bound_material",
    "bound_local_only",
    "missing_asset",
    "needs_merge_edit",
  ]),
});
export type ShotMatchedAsset = z.infer<typeof ShotMatchedAssetSchema>;

export const ShotRiskFlagSchema = z.object({
  code: z.enum([
    "MISSING_ASSET",
    "REF_IMAGE_OVERFLOW",
    "SOFT_MODERATION_RISK",
    "DIALOGUE_OVERSPEED",
    "LITERARY_REGRESSION",
    "ACTION_OVERLOAD",
    "CONTINUITY_BROKEN",
    "FACE_85MM_RISK",
    "CLIP_DURATION_OVERFLOW",
  ]),
  severity: z.enum(["error", "warn"]),
  message: z.string(),
  suggestedFix: z.string().optional(),
});
export type ShotRiskFlag = z.infer<typeof ShotRiskFlagSchema>;

export const ShotDialogueLineSchema = z.object({
  speakerCode: z.string().default(""),
  voiceAssetCode: z.string().optional(),
  delivery: z.string().default(""),
  line: z.string().default(""),
  charCount: z.number().int().nonnegative().default(0),
  estimatedSec: z.number().nonnegative().default(0),
  mouthSync: z.enum(["口型同步", "VO閉嘴"]).default("口型同步"),
});
export type ShotDialogueLine = z.infer<typeof ShotDialogueLineSchema>;

export const StoryboardShotSchema = z.object({
  shotId: z.string().min(1),
  shotNumber: z.string().min(1), // 強制 SH01, SH02... 避開場景碼 S01-S07
  clipId: z.string().min(1), // CL01, CL02...
  approvalStatus: ShotApprovalStatusSchema.default("draft"),
  startSec: z.number().nonnegative().default(0),
  endSec: z.number().nonnegative().default(0),
  durationSec: z.number().positive().default(3),
  shotSize: z.string().default("中景"),
  cameraStyleId: CameraMotionTypeSchema.optional(),
  cameraMoveSummary: z.string().default("固定微推"),
  openingFrame: z.string().default(""),
  mainAction: z.string().default(""),
  endState: z.string().default(""),
  assetCodes: z.array(z.string()).default([]),
  matchedAssets: z.array(ShotMatchedAssetSchema).default([]),
  riskFlags: z.array(ShotRiskFlagSchema).default([]),
  aspectRatio: ImageAspectRatioSchema.default("21:9"),
  selectedKeyframeId: z.string().optional(),
  keyframes: z.array(ShotKeyframeTakeSchema).default([]),
  cameraSpecs: z
    .object({
      angle: z.string().optional(),
      lensFocal: z.string().optional(),
      stability: z.string().optional(),
      movementSeal: z.string().optional(),
    })
    .optional(),
  actingMicroCues: z.string().optional(),
  lightingBurst: z.string().optional(),
  dialogue: z.array(ShotDialogueLineSchema).default([]),
  silentSpeakers: z.array(z.string()).default([]),
  soundHint: z.string().default(""),
  controlTags: z.array(z.string()).default([]),
  transitionNote: z.string().default("硬切"),
  continuityNote: z.string().optional(),
  manualEdited: z.boolean().default(false),
  shotVersion: z.number().int().min(1).default(1),
});
export type StoryboardShot = z.infer<typeof StoryboardShotSchema>;

export const StoryboardClipSchema = z.object({
  clipId: z.string().min(1),
  title: z.string().default(""),
  targetDurationSec: z.number().positive().default(12),
  recommendedEngine: IdeaVideoEngineSchema.default("happywan"),
  recommendedPlatform: IdeaPlatformSchema.default("renoise"),
  recommendedPresetId: z.string().default("renoise.happywan_cn"),
  generationMode: IdeaGenerationModeSchema.default("R2V"),
  routeRationale: z.string().default(""),
  cutStyle: z.string().default("硬切"),
  genrePacing: z.string().default("暗黑寫實懸疑，節奏遞進"),
  crossClipCut: z.string().optional(),
  audioBridge: z.string().optional(),
  shotIds: z.array(z.string()).default([]),
});
export type StoryboardClip = z.infer<typeof StoryboardClipSchema>;

export const StoryboardPayloadSchema = z.object({
  inputSource: z.enum(["upstream", "paste", "file"]).default("upstream"),
  inputFilePath: z.string().optional(),
  inputScriptText: z.string().default(""),
  styleBible: IdeaStyleBibleSchema.prefault({}),
  clips: z.array(StoryboardClipSchema).default([]),
  shots: z.array(StoryboardShotSchema).default([]),
});
export type StoryboardPayload = z.infer<typeof StoryboardPayloadSchema>;

// === Stage 3 點評修訂提案（Surgical Patch + 3-Way 防互蓋）===
export const RevisionPatchOpSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("update"),
    shotId: z.string().min(1),
    patch: z.record(z.string(), z.unknown()),
    reason: z.string().default(""),
  }),
  z.object({
    op: z.literal("insert_after"),
    afterShotId: z.string().nullable(),
    clipId: z.string().min(1),
    newShot: z.record(z.string(), z.unknown()),
    reason: z.string().default(""),
  }),
  z.object({
    op: z.literal("delete"),
    shotId: z.string().min(1),
    reason: z.string().default(""),
  }),
]);
export type RevisionPatchOp = z.infer<typeof RevisionPatchOpSchema>;

export const ContinuityConflictAlertSchema = z.object({
  shotId: z.string(),
  shotNumber: z.string(),
  attemptedOp: z.string(),
  message: z.string(),
});
export type ContinuityConflictAlert = z.infer<typeof ContinuityConflictAlertSchema>;

export const RevisionProposalSchema = z.object({
  proposalId: z.string().min(1),
  ideaId: z.string().min(1),
  runId: z.string().min(1),
  engine: AgentEngineIdSchema,
  modelUsed: z.string().default(""),
  createdAt: z.string(),
  status: z.enum(["pending", "applied", "rejected"]).default("pending"),
  baseVersion: z.number().int().min(1),
  baseShotVersions: z.record(z.string(), z.number().int().min(1)).default({}),
  globalComment: z.string().optional(),
  shotComments: z.record(z.string(), z.string()).default({}),
  targetShotIds: z.array(z.string()).default([]),
  allowAdjacent: z.boolean().default(true),
  revisionAudit3Lines: z.array(z.string()).default([]),
  targetPatches: z.array(RevisionPatchOpSchema).default([]),
  proposedAdjacentPatches: z.array(RevisionPatchOpSchema).default([]),
  continuityConflictAlerts: z.array(ContinuityConflictAlertSchema).default([]),
  violations: z.array(z.string()).default([]),
  loadedSkills: z.array(LoadedSkillMetaSchema).default([]),
  contextWarnings: z.array(z.string()).default([]),
});
export type RevisionProposal = z.infer<typeof RevisionProposalSchema>;

// === Stage 4 完整提示詞 ===
export const PromptLintIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(["hard", "soft"]),
  message: z.string(),
  suggestedFix: z.string().optional(),
});
export type PromptLintIssue = z.infer<typeof PromptLintIssueSchema>;

export const PromptOverrideLogSchema = z.object({
  code: z.string(),
  overriddenAt: z.string(),
  overriddenBy: z.string().default("director"),
  note: z.string().optional(),
});
export type PromptOverrideLog = z.infer<typeof PromptOverrideLogSchema>;

export const PromptCanvasBindingSchema = z.object({
  assetCode: z.string(),
  role: z.string(),
  label: z.string(),
  bindOrder: z.number().int().positive(),
  renoiseMaterialId: z.string().optional(),
  localAssetId: z.string().optional(),
  filePath: z.string().optional(),
  httpUrl: z.string().optional(),
  handle: z.enum(["ref_images", "ref_audios", "first_frame", "end_frame", "ref_videos"]),
});
export type PromptCanvasBinding = z.infer<typeof PromptCanvasBindingSchema>;

export const ShotCameraBindingSchema = z.object({
  shotId: z.string().optional(),
  shotNumber: z.string().min(1),
  startSec: z.number().nonnegative().default(0),
  endSec: z.number().nonnegative().default(0),
  durationSec: z.number().positive().default(3),
  shotSize: z.string().optional(),
  cameraStyleId: CameraMotionTypeSchema,
  cameraStyleName: z.string().optional(),
  cameraMoveSummary: z.string().default(""),
  feelingEffect: z.string().optional(),
  focalLengthHint: z.string().optional(),
  autoMatched: z.boolean().default(false),
});
export type ShotCameraBinding = z.infer<typeof ShotCameraBindingSchema>;

export const CompiledClipPromptSchema = z.object({
  clipId: z.string().min(1),
  title: z.string().default(""),
  shotNumbers: z.array(z.string()).default([]),
  durationSec: z.number().positive(),
  engine: IdeaVideoEngineSchema,
  platform: IdeaPlatformSchema,
  presetId: z.string(),
  generationMode: IdeaGenerationModeSchema,
  aspectRatio: ImageAspectRatioSchema.default("21:9"),
  templatePrompt: z.string(),
  compiledPrompt: z.string(),
  verbatimLocked: z.boolean().default(true),
  manuallyEdited: z.boolean().default(false),
  templatePromptOutOfSync: z.boolean().default(false),
  contentSha256: z.string(),
  charCount: z.number().int().nonnegative().default(0),
  canvasBindings: z.array(PromptCanvasBindingSchema).default([]),
  shotCameraBindings: z.array(ShotCameraBindingSchema).default([]),
  missingAssetCodes: z.array(z.string()).default([]),
  hardBlockers: z.array(PromptLintIssueSchema).default([]),
  softWarnings: z.array(PromptLintIssueSchema).default([]),
  overriddenWarnings: z.array(PromptOverrideLogSchema).default([]),
  agentSelfCheckSummary: z.string().optional(),
  loadedSkills: z.array(LoadedSkillMetaSchema).default([]),
  contextWarnings: z.array(z.string()).default([]),
  compiledByEngine: AgentEngineIdSchema,
  compiledByModel: z.string().default(""),
  compiledAt: z.string(),
  compileError: z.string().optional(),
});
export type CompiledClipPrompt = z.infer<typeof CompiledClipPromptSchema>;

export const PromptPackPayloadSchema = z.object({
  sourceStoryboardVersion: z.number().int().min(1),
  clips: z.array(CompiledClipPromptSchema).default([]),
});
export type PromptPackPayload = z.infer<typeof PromptPackPayloadSchema>;

// === 演變單版本、元資料、執行紀錄與狀態 ===
export const IdeaStageVersionMetaSchema = z.object({
  version: z.number().int().min(1),
  stage: IdeaStageSchema,
  createdAt: z.string(),
  author: z.string().default("user"),
  engine: AgentEngineIdSchema.optional(),
  modelUsed: z.string().optional(),
  derivedFromStageVersion: z.number().int().min(1).optional(),
  loadedSkills: z.array(LoadedSkillMetaSchema).default([]),
  contextWarnings: z.array(z.string()).default([]),
  tokens: z
    .object({
      input: z.number().nonnegative().optional(),
      output: z.number().nonnegative().optional(),
    })
    .optional(),
  elapsedMs: z.number().nonnegative().optional(),
  summary: z.string().optional(),
});
export type IdeaStageVersionMeta = z.infer<typeof IdeaStageVersionMetaSchema>;

export const IdeaStageVersionSchema = IdeaStageVersionMetaSchema.extend({
  data: z.unknown(),
});
export type IdeaStageVersion<T = unknown> = IdeaStageVersionMeta & { data: T };

export const IdeaSummarySchema = z.object({
  ideaId: z.string().min(1),
  projectId: z.string().min(1),
  episodeId: z.string().optional(),
  title: z.string().min(1),
  slug: z.string().min(1),
  revision: z.number().int().min(1).default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  currentVersions: z
    .object({
      prose: z.number().int().min(1).optional(),
      script: z.number().int().min(1).optional(),
      storyboard: z.number().int().min(1).optional(),
      prompts: z.number().int().min(1).optional(),
    })
    .default({}),
  pendingProposalId: z.string().nullable().default(null),
});
export type IdeaSummary = z.infer<typeof IdeaSummarySchema>;

export const IdeaDocumentMetaSchema = IdeaSummarySchema.extend({
  derivedFromVersions: z
    .object({
      script: z.number().int().min(1).optional(), // 源自 prose vN
      storyboard: z.number().int().min(1).optional(), // 源自 script vN
      prompts: z.number().int().min(1).optional(), // 源自 storyboard vN
    })
    .default({}),
  stageParams: IdeaStageParamsSchema.default({}),
  activeRunIds: z.record(z.string(), z.string()).default({}),
  versionHistory: z
    .object({
      prose: z.array(IdeaStageVersionMetaSchema).default([]),
      script: z.array(IdeaStageVersionMetaSchema).default([]),
      storyboard: z.array(IdeaStageVersionMetaSchema).default([]),
      prompts: z.array(IdeaStageVersionMetaSchema).default([]),
    })
    .prefault({}),
});
export type IdeaDocumentMeta = z.infer<typeof IdeaDocumentMetaSchema>;

export const AgentRunPhaseSchema = z.enum([
  "PREPARING_CONTEXT",
  "SPAWNING",
  "STREAMING",
  "VALIDATING",
  "AUTO_REPAIRING",
  "DONE",
]);
export type AgentRunPhase = z.infer<typeof AgentRunPhaseSchema>;

export const AgentRunRecordSchema = z.object({
  runId: z.string().min(1),
  projectId: z.string().min(1),
  ideaId: z.string().min(1),
  stage: IdeaStageSchema,
  kind: z.enum(["generate", "revise_storyboard", "compile_prompts"]),
  engine: AgentEngineIdSchema,
  modelRequested: z.string().optional(),
  profileRequested: z.string().optional(),
  modelUsed: z.string().optional(),
  status: z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"]),
  phase: AgentRunPhaseSchema.default("PREPARING_CONTEXT"),
  phaseText: z.string().default("準備上下文中..."),
  progressPct: z.number().min(0).max(100).default(0),
  clipProgress: z
    .object({
      current: z.number().int().nonnegative(),
      total: z.number().int().positive(),
      clipId: z.string().optional(),
      engineLabel: z.string().optional(),
    })
    .optional(),
  targetShotIds: z.array(z.string()).default([]),
  clipIds: z.array(z.string()).optional(),
  bytesReceived: z.number().int().nonnegative().default(0),
  streamPreview: z.string().default(""),
  tokens: z
    .object({
      input: z.number().nonnegative().optional(),
      output: z.number().nonnegative().optional(),
    })
    .optional(),
  loadedSkills: z.array(LoadedSkillMetaSchema).default([]),
  contextWarnings: z.array(z.string()).default([]),
  resultVersion: z.number().int().min(1).optional(),
  resultProposalId: z.string().optional(),
  error: z.string().optional(),
  canRetryWithOtherEngine: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().optional(),
  requestSnapshot: z.record(z.string(), z.unknown()).optional(),
});
export type AgentRunRecord = z.infer<typeof AgentRunRecordSchema>;

export const AgentStatusInfoSchema = z.object({
  engineId: AgentEngineIdSchema,
  displayName: z.string(),
  status: AgentHealthStatusSchema,
  activeRunCount: z.number().int().nonnegative(),
  maxConcurrency: z.number().int().positive(),
  queuedCount: z.number().int().nonnegative(),
  defaultModel: z.string(),
  availableModels: z.array(z.string()).default([]),
  availableProfiles: z.array(z.string()).default([]),
  hint: z.string(),
  lastCheckedAt: z.string(),
});
export type AgentStatusInfo = z.infer<typeof AgentStatusInfoSchema>;

export const CanvasSyncClipStatusSchema = z.object({
  clipId: z.string(),
  title: z.string(),
  currentPromptVersion: z.number().int().min(1),
  currentPromptSha256: z.string(),
  syncState: z.enum(["not_exported", "up_to_date", "outdated_on_canvas"]),
  exportedPromptVersion: z.number().int().min(1).optional(),
  existingNodeIds: z.array(z.string()).default([]),
});
export type CanvasSyncClipStatus = z.infer<typeof CanvasSyncClipStatusSchema>;
