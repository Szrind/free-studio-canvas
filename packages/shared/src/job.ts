import { z } from "zod";

export const JobStatusSchema = z.enum([
  "QUOTED",
  "AWAITING_APPROVAL",
  "QUEUED",
  "RUNNING",
  "DOWNLOADING",
  "SUCCEEDED",
  "FAILED",
  "REJECTED",
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const QuoteResultSchema = z.object({
  projectId: z.string(),
  nodeId: z.string(),
  nodeType: z.enum(["image_gen", "video_gen"]),
  provider: z.string(),
  presetId: z.string(),
  modelId: z.string(),
  providerMode: z.enum(["mock", "live"]),
  estimatedUsd: z.number().nonnegative(),
  estimatedCredits: z.number().nonnegative().optional(),
  balanceCredits: z.number().nonnegative().optional(),
  pricingSource: z.enum(["venice_quote_api", "renoise_estimate_api", "preset_estimate", "mock"]),
  resolvedPrompt: z.string(),
  resolvedInputs: z.object({
    firstFramePath: z.string().optional(),
    endFramePath: z.string().optional(),
    refImagePaths: z.array(z.string()).default([]),
    refVideoPaths: z.array(z.string()).default([]),
    refAudioPaths: z.array(z.string()).default([]),
  }),
  resolvedParams: z.record(z.string(), z.unknown()),
  warnings: z.array(z.string()).default([]),
});
export type QuoteResult = z.infer<typeof QuoteResultSchema>;

export const ContinuityTimeOfDaySchema = z.enum([
  "day",
  "night",
  "golden_hour",
  "overcast",
  "unknown",
]);
export type ContinuityTimeOfDay = z.infer<typeof ContinuityTimeOfDaySchema>;

export const ContinuityShotBriefSchema = z.object({
  label: z.string(),
  shotNumber: z.string().optional(),
  clipId: z.string().optional(),
  nodeId: z.string().optional(),
  thumbUrl: z.string().optional(),
  promptSummary: z.string().default(""),
  lightingHint: z.string().optional(),
  timeOfDay: ContinuityTimeOfDaySchema.optional(),
  status: z
    .enum(["rendered", "keyframe", "reference", "planned", "pending"])
    .default("planned"),
});
export type ContinuityShotBrief = z.infer<typeof ContinuityShotBriefSchema>;

export const JobContinuityContextSchema = z.object({
  source: z
    .enum(["storyboard", "canvas_chain", "replication", "canvas_order", "none"])
    .default("none"),
  prev: ContinuityShotBriefSchema.nullable().default(null),
  current: ContinuityShotBriefSchema.nullable().default(null),
  next: ContinuityShotBriefSchema.nullable().default(null),
  lightingShiftWarning: z.boolean().default(false),
});
export type JobContinuityContext = z.infer<typeof JobContinuityContextSchema>;

export const JobRecordSchema = z.object({
  jobId: z.string(),
  projectId: z.string(),
  episodeId: z.string().optional(),
  nodeId: z.string(),
  nodeType: z.enum(["image_gen", "video_gen"]),
  status: JobStatusSchema,
  requestedBy: z.string().default("web-ui"),
  provider: z.string(),
  presetId: z.string(),
  modelId: z.string(),
  providerMode: z.enum(["mock", "live"]).default("mock"),
  estimatedUsd: z.number().nonnegative().default(0),
  estimatedCredits: z.number().nonnegative().optional(),
  creditsCharged: z.number().nonnegative().optional(),
  progressPct: z.number().min(0).max(100).default(0),
  providerJobId: z.string().optional(),
  quoteSnapshot: QuoteResultSchema,
  resultNodeId: z.string().optional(),
  takeId: z.string().optional(),
  outputPath: z.string().optional(),
  outputHttpUrl: z.string().optional(),
  thumbPath: z.string().optional(),
  thumbHttpUrl: z.string().optional(),
  note: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  approvedAt: z.string().optional(),
  approvedBy: z.string().optional(),
  completedAt: z.string().optional(),
  /** 動態查詢時附帶的輕量前後鏡連戲預覽（不寫入磁碟持久化 JSON） */
  continuityContext: JobContinuityContextSchema.optional(),
});
export type JobRecord = z.infer<typeof JobRecordSchema>;

export const StudioEventSchema = z.object({
  type: z.enum([
    "connected",
    "canvas.updated",
    "asset.imported",
    "analysis.completed",
    "job.created",
    "job.awaiting_approval",
    "job.updated",
    "job.completed",
    "job.failed",
    "project.updated",
    "idea.updated",
    "idea.run.started",
    "idea.run.progress",
    "idea.run.chunk",
    "idea.run.heartbeat",
    "idea.run.completed",
    "idea.run.failed",
  ]),
  projectId: z.string(),
  timestamp: z.string(),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type StudioEvent = z.infer<typeof StudioEventSchema>;
