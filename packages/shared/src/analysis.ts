import { z } from "zod";

export const ShotStructureTagsSchema = z.object({
  shotSize: z.string().default("待標註"),
  cameraMove: z.string().default("待標註"),
  pacing: z.string().default("中速"),
  causalRole: z.string().default("待外部 Agent / 人工標註戲劇因果角色（不竄改劇情與台詞順序）"),
  notes: z.string().default(""),
});

export const ShotAnalysisSchema = z.object({
  shotIndex: z.number().int().min(1),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  durationSec: z.number().nonnegative(),
  keyframeStartPath: z.string(),
  keyframeMidPath: z.string().optional(),
  keyframeEndPath: z.string().optional(),
  keyframeStartUrl: z.string(),
  keyframeMidUrl: z.string().optional(),
  keyframeEndUrl: z.string().optional(),
  structureTags: ShotStructureTagsSchema,
});
export type ShotAnalysis = z.infer<typeof ShotAnalysisSchema>;

export const VideoMetaSchema = z.object({
  durationSec: z.number().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  aspectRatio: z.string(),
  fps: z.number().nonnegative(),
  hasAudio: z.boolean().default(false),
  sizeBytes: z.number().nonnegative().default(0),
});
export type VideoMeta = z.infer<typeof VideoMetaSchema>;

export const VideoAnalysisSchema = z.object({
  analysisId: z.string(),
  projectId: z.string(),
  createdAt: z.string(),
  sourceType: z.enum(["upload", "local_path", "url"]),
  sourceUrl: z.string().optional(),
  sourceFileName: z.string(),
  sourceVideoPath: z.string(),
  sourceVideoUrl: z.string(),
  audioTrackPath: z.string().optional(),
  audioTrackUrl: z.string().optional(),
  analysisJsonPath: z.string(),
  detectionParams: z.object({
    sceneThreshold: z.number(),
    minShotDurationSec: z.number(),
    usedFallbackInterval: z.boolean().default(false),
  }),
  meta: VideoMetaSchema,
  contactSheets: z
    .array(
      z.object({
        index: z.number().int().min(1),
        filePath: z.string(),
        httpUrl: z.string(),
        shotIndices: z.array(z.number().int().min(1)),
      })
    )
    .default([]),
  shots: z.array(ShotAnalysisSchema).default([]),
});
export type VideoAnalysis = z.infer<typeof VideoAnalysisSchema>;

export const HttpExternalUrlSchema = z
  .string()
  .url()
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "僅允許 http:// 或 https:// 公開影片網址" }
  );

export const AnalyzeVideoRequestSchema = z.object({
  sourceUrl: HttpExternalUrlSchema.optional(),
  localVideoPath: z.string().min(1).optional(),
  sceneThreshold: z.number().min(0.05).max(0.95).default(0.28),
  minShotDurationSec: z.number().min(0.3).max(15).default(0.8),
  maxShots: z.number().int().min(1).max(120).default(40),
  fallbackIntervalSec: z.number().min(1).max(30).default(3),
});
export type AnalyzeVideoRequest = z.infer<typeof AnalyzeVideoRequestSchema>;

export const BuildCanvasFromAnalysisRequestSchema = z.object({
  expectedRevision: z.number().int().min(1),
  episodeId: z.string().optional(),
  shotIndices: z.array(z.number().int().min(1)).optional(),
  includeImageNodes: z.boolean().default(true),
  includeVideoNodes: z.boolean().default(true),
  defaultVideoPresetId: z.string().default("venice.happywan_r2v"),
  defaultImagePresetId: z.string().default("venice.seedream_v5_5"),
  updatedBy: z.string().optional(),
});
export type BuildCanvasFromAnalysisRequest = z.infer<typeof BuildCanvasFromAnalysisRequestSchema>;
