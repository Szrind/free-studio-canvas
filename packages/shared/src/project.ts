import { z } from "zod";
import { ActiveStyleProfileSchema, FilmLookPresetSchema } from "./style.js";

/**
 * 四層（＋本地快取層）電影專案資料夾結構常數（與本機冷備份／雲端硬碟無縫對齊）
 */
export const FOUR_TIER_DIRS = {
  skills: "01_Skills導演系統",
  assets: "02_人設與場景資產",
  scripts: "03_劇本與分鏡交接單",
  masters: "04_成品母帶",
  cache: "05_工作台快取",
} as const;

export const ProjectSettingsSchema = z.object({
  requireApprovalForPaidRuns: z.boolean().default(true),
  autoApproveBelowUsd: z.number().min(0).default(0),
  defaultAspectRatio: z.string().default("21:9"),
  defaultDraftResolution: z.enum(["480p", "720p", "1080p"]).default("480p"),
  archiveTargetStructure: z.literal("ai-master-4tier").default("ai-master-4tier"),
  readonlyExternalContextPaths: z.array(z.string()).default([]),
  telegramNotifyEnabled: z.boolean().default(false),
  publicBaseUrl: z.string().default(""),
  styleProfile: ActiveStyleProfileSchema.prefault({}),
  customFilmLooks: z.array(FilmLookPresetSchema).default([]),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

/**
 * 專供局部設定更新使用（不含 .default()/.prefault()，防止 Zod 4 partial 洗掉既有 styleProfile / customFilmLooks 與其他開關）
 */
export const ProjectSettingsPatchSchema = z.object({
  requireApprovalForPaidRuns: z.boolean().optional(),
  autoApproveBelowUsd: z.number().min(0).optional(),
  defaultAspectRatio: z.string().optional(),
  defaultDraftResolution: z.enum(["480p", "720p", "1080p"]).optional(),
  archiveTargetStructure: z.literal("ai-master-4tier").optional(),
  readonlyExternalContextPaths: z.array(z.string()).optional(),
  telegramNotifyEnabled: z.boolean().optional(),
  publicBaseUrl: z.string().optional(),
  styleProfile: ActiveStyleProfileSchema.optional(),
  customFilmLooks: z.array(FilmLookPresetSchema).optional(),
});
export type ProjectSettingsPatch = z.infer<typeof ProjectSettingsPatchSchema>;

export const DEFAULT_EPISODE_ID = "default";

export const EpisodeMetaSchema = z.object({
  episodeId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  nodeCount: z.number().int().nonnegative().optional(),
  revision: z.number().int().min(1).optional(),
});
export type EpisodeMeta = z.infer<typeof EpisodeMetaSchema>;

export const ProjectMetaSchema = z.object({
  schemaVersion: z.string().default("1.0.0"),
  projectId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  settings: ProjectSettingsSchema,
  activeAnalysisId: z.string().nullable().default(null),
  episodes: z.array(EpisodeMetaSchema).default([]),
  activeEpisodeId: z.string().default(DEFAULT_EPISODE_ID),
});
export type ProjectMeta = z.infer<typeof ProjectMetaSchema>;

export const AssetRoleSchema = z.enum([
  "character",
  "scene",
  "prop",
  "style",
  "audio",
  "reference_video",
  "other",
]);
export type AssetRole = z.infer<typeof AssetRoleSchema>;

export const ExternalRefsSchema = z
  .object({
    renoiseMaterialId: z.string().optional(),
    renoiseTaskId: z.string().optional(),
  })
  .optional();

export const AssetRecordSchema = z.object({
  assetId: z.string(),
  label: z.string(),
  assetRole: AssetRoleSchema.default("other"),
  assetCode: z.string().optional(),
  mediaType: z.enum(["image", "video", "audio", "document"]).default("image"),
  fileName: z.string(),
  relativePath: z.string(),
  absolutePath: z.string(),
  httpUrl: z.string(),
  sizeBytes: z.number().nonnegative().default(0),
  createdAt: z.string(),
  externalRefs: ExternalRefsSchema,
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const ManifestOutputEntrySchema = z.object({
  nodeId: z.string(),
  takeId: z.string(),
  jobId: z.string(),
  mediaType: z.enum(["image", "video", "audio"]),
  relativePath: z.string(),
  absolutePath: z.string(),
  httpUrl: z.string(),
  thumbPath: z.string().optional(),
  thumbUrl: z.string().optional(),
  durationSec: z.number().optional(),
  resolution: z.string().optional(),
  selected: z.boolean().default(false),
  createdAt: z.string(),
});
export type ManifestOutputEntry = z.infer<typeof ManifestOutputEntrySchema>;

export const ManifestSchema = z.object({
  schemaVersion: z.string().default("1.0.0"),
  projectId: z.string(),
  updatedAt: z.string(),
  revision: z.number().int().min(1),
  projectRoot: z.string(),
  directories: z.object({
    skills: z.string(),
    assets: z.string(),
    scripts: z.string(),
    masters: z.string(),
    cache: z.string(),
  }),
  assets: z.array(AssetRecordSchema).default([]),
  analyses: z
    .array(
      z.object({
        analysisId: z.string(),
        sourceVideoPath: z.string(),
        audioTrackPath: z.string().optional(),
        analysisJsonPath: z.string(),
        contactSheetPaths: z.array(z.string()).default([]),
        shotCount: z.number().int().nonnegative(),
        createdAt: z.string(),
      })
    )
    .default([]),
  outputs: z.array(ManifestOutputEntrySchema).default([]),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const ProviderIdSchema = z.enum(["venice", "renoise", "mock", "custom"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PresetSchema = z.object({
  id: z.string(),
  provider: ProviderIdSchema,
  kind: z.enum(["image", "video", "audio", "text"]),
  mode: z.string(),
  modelId: z.string(),
  displayName: z.string(),
  displayNameEn: z.string().optional(),
  endpoint: z.string(),
  enabled: z.boolean().default(true),
  maxInputImages: z.number().int().nonnegative().optional(),
  maxPayloadMiB: z.number().positive().optional(),
  defaults: z.record(z.string(), z.unknown()).default({}),
  supportedResolutions: z.array(z.string()).optional(),
  supportedDurations: z.array(z.string()).optional(),
  pricing: z
    .object({
      unit: z.string(),
      estimatedUsd: z.number().nonnegative().optional(),
      usdPerSecByResolution: z.record(z.string(), z.number().nonnegative()).optional(),
    })
    .optional(),
  rules: z.record(z.string(), z.unknown()).optional(),
});
export type Preset = z.infer<typeof PresetSchema>;

export const PresetsFileSchema = z.object({
  schemaVersion: z.string().default("1.0.0"),
  updatedAt: z.string(),
  notes: z.string().optional(),
  presets: z.array(PresetSchema),
});
export type PresetsFile = z.infer<typeof PresetsFileSchema>;
