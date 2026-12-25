import { z } from "zod";

/**
 * 支援之生圖／首幀／合圖畫幅比例（全對齊 Seedream 5.5 實測 8 種原生比例）
 */
export const ImageAspectRatioSchema = z.enum([
  "21:9",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "1:1",
]);
export type ImageAspectRatio = z.infer<typeof ImageAspectRatioSchema>;

// ============================================================================
// Pillar 1: 分鏡視覺首幀牆（Shot Keyframe Wall）
// ============================================================================

export const ShotKeyframeTakeSchema = z.object({
  keyframeId: z.string().min(1),
  createdAt: z.string(),
  aspectRatio: ImageAspectRatioSchema.default("21:9"),
  provider: z.enum(["renoise", "venice", "mock"]),
  modelId: z.string(),
  prompt: z.string(),
  filePath: z.string(),
  httpUrl: z.string(),
  renoiseTaskId: z.string().optional(),
  renoiseMaterialId: z.string().optional(),
  creditsCharged: z.number().optional(),
  estimatedUsd: z.number().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
export type ShotKeyframeTake = z.infer<typeof ShotKeyframeTakeSchema>;

export const KeyframeQuoteRequestSchema = z.object({
  shotIds: z.array(z.string().min(1)).min(1).max(12),
  aspectRatio: ImageAspectRatioSchema.default("21:9"),
  provider: z.enum(["renoise", "venice"]).default("renoise"),
  modelId: z.string().optional(),
  resolution: z.enum(["1k", "2k"]).default("1k"),
  includeMatchedRefs: z.boolean().default(true),
  customPrompts: z.record(z.string(), z.string()).optional(),
});
export type KeyframeQuoteRequest = z.infer<typeof KeyframeQuoteRequestSchema>;

export const KeyframeGenerateRequestSchema = KeyframeQuoteRequestSchema.extend({
  expectedIdeaRevision: z.number().int().min(1).optional(),
});
export type KeyframeGenerateRequest = z.infer<typeof KeyframeGenerateRequestSchema>;

export interface KeyframeQuoteItem {
  shotId: string;
  shotNumber: string;
  compiledPrompt: string;
  refLabels: string[];
  aspectRatio: ImageAspectRatio;
  provider: "renoise" | "venice";
  modelId: string;
  estimatedCredits?: number;
  estimatedUsd?: number;
}

export interface KeyframeQuoteResponse {
  provider: "renoise" | "venice";
  modelId: string;
  aspectRatio: ImageAspectRatio;
  resolution: "1k" | "2k";
  items: KeyframeQuoteItem[];
  totalCredits?: number;
  totalUsd?: number;
  warnings: string[];
}

// ============================================================================
// Pillar 2: 多段 Clip 一鍵串片匯出完整單集 MP4（Episode Assembly）
// ============================================================================

export const AssemblyTransitionSchema = z.enum(["hard_cut", "fade_black", "crossfade"]);
export type AssemblyTransition = z.infer<typeof AssemblyTransitionSchema>;

export const AssemblyResolutionSchema = z.enum(["match_first", "1080p", "720p"]);
export type AssemblyResolution = z.infer<typeof AssemblyResolutionSchema>;

export const AssemblyClipInputSchema = z.object({
  nodeId: z.string().min(1),
  takeId: z.string().min(1),
  episodeId: z.string().optional(),
  label: z.string().optional(),
});
export type AssemblyClipInput = z.infer<typeof AssemblyClipInputSchema>;

export const AssembleEpisodeRequestSchema = z.object({
  title: z.string().min(1).max(120),
  episodeId: z.string().optional(),
  clips: z.array(AssemblyClipInputSchema).min(1).max(40),
  transition: AssemblyTransitionSchema.default("hard_cut"),
  transitionSec: z.number().min(0.1).max(1.5).default(0.35),
  targetAspectRatio: z.enum(["match_first", "21:9", "16:9", "9:16"]).default("match_first"),
  targetResolution: AssemblyResolutionSchema.default("match_first"),
});
export type AssembleEpisodeRequest = z.infer<typeof AssembleEpisodeRequestSchema>;

export const EpisodeAssemblyClipRecordSchema = z.object({
  nodeId: z.string(),
  takeId: z.string(),
  episodeId: z.string(),
  label: z.string(),
  durationSec: z.number().nonnegative(),
});

export const EpisodeAssemblyRecordSchema = z.object({
  assemblyId: z.string().min(1),
  projectId: z.string().min(1),
  episodeId: z.string().default("default"),
  title: z.string().min(1),
  createdAt: z.string(),
  transition: AssemblyTransitionSchema.default("hard_cut"),
  transitionSec: z.number().default(0.35),
  targetAspectRatio: z.string().default("match_first"),
  targetResolution: AssemblyResolutionSchema.default("match_first"),
  clipCount: z.number().int().min(1),
  totalDurationSec: z.number().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  sizeBytes: z.number().int().nonnegative(),
  filePath: z.string(),
  httpUrl: z.string(),
  posterUrl: z.string().optional(),
  clips: z.array(EpisodeAssemblyClipRecordSchema).default([]),
});
export type EpisodeAssemblyRecord = z.infer<typeof EpisodeAssemblyRecordSchema>;

// ============================================================================
// Pillar 3: 雙庫角色＋道具合圖減負（Renoise 角色/產品庫 × VPS 本機資產庫）
// ============================================================================

export const RenoiseSubjectKindSchema = z.enum(["character", "product"]);
export type RenoiseSubjectKind = z.infer<typeof RenoiseSubjectKindSchema>;

export const RenoiseSubjectItemSchema = z.object({
  ref: z.string().min(1),
  kind: RenoiseSubjectKindSchema,
  owner: z.string().default("me"),
  name: z.string().min(1),
  description: z.string().default(""),
  photos: z.array(z.string()).default([]),
  voice: z.string().nullable().optional(),
});
export type RenoiseSubjectItem = z.infer<typeof RenoiseSubjectItemSchema>;

export const CompositeSourceSlotSchema = z.object({
  slotRole: z.enum(["character", "costume", "prop", "scene"]).default("character"),
  source: z.enum(["renoise_subject", "renoise_material", "vps_asset"]),
  label: z.string().default(""),
  renoiseMaterialId: z.string().optional(),
  renoiseSubjectRef: z.string().optional(),
  localAssetId: z.string().optional(),
});
export type CompositeSourceSlot = z.infer<typeof CompositeSourceSlotSchema>;

export const CompositeQuoteRequestSchema = z.object({
  slots: z.array(CompositeSourceSlotSchema).min(1).max(4),
  aspectRatio: ImageAspectRatioSchema.default("3:4"),
  provider: z.enum(["renoise", "venice"]).default("renoise"),
  modelId: z.string().optional(),
  resolution: z.enum(["1k", "2k"]).default("1k"),
  prompt: z.string().min(1).max(3000),
});
export type CompositeQuoteRequest = z.infer<typeof CompositeQuoteRequestSchema>;

export const CompositeRunRequestSchema = CompositeQuoteRequestSchema.extend({
  outputName: z.string().min(1).max(80).default("合圖角色定妝"),
  saveAssetRole: z.enum(["character", "prop", "scene"]).default("character"),
  addToCanvas: z.boolean().default(true),
  episodeId: z.string().optional(),
  renoiseSubjectAction: z.enum(["none", "create", "append_photos"]).default("none"),
  renoiseSubjectKind: RenoiseSubjectKindSchema.default("character"),
  renoiseSubjectRef: z.string().optional(),
  renoiseSubjectDescription: z.string().max(1500).optional(),
});
export type CompositeRunRequest = z.infer<typeof CompositeRunRequestSchema>;

export interface CompositeQuoteResponse {
  provider: "renoise" | "venice";
  modelId: string;
  aspectRatio: ImageAspectRatio;
  resolution: "1k" | "2k";
  slotCount: number;
  estimatedCredits?: number;
  estimatedUsd?: number;
  warnings: string[];
}

export const CompositeResultRecordSchema = z.object({
  compositeId: z.string().min(1),
  createdAt: z.string(),
  outputName: z.string(),
  aspectRatio: ImageAspectRatioSchema,
  provider: z.enum(["renoise", "venice", "mock"]),
  modelId: z.string(),
  prompt: z.string(),
  creditsCharged: z.number().optional(),
  estimatedUsd: z.number().optional(),
  assetId: z.string(),
  assetCode: z.string(),
  assetRole: z.enum(["character", "prop", "scene"]),
  filePath: z.string(),
  httpUrl: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  renoiseTaskId: z.string().optional(),
  renoiseMaterialId: z.string().optional(),
  renoiseSubjectRef: z.string().optional(),
  canvasNodeId: z.string().optional(),
  slots: z.array(CompositeSourceSlotSchema).default([]),
});
export type CompositeResultRecord = z.infer<typeof CompositeResultRecordSchema>;
