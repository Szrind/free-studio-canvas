import { z } from "zod";
import { AssetRoleSchema, ExternalRefsSchema, ProviderIdSchema } from "./project.js";
import { CameraMotionTypeSchema } from "./style.js";

export const PositionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const PromptHistoryCameraSnapSchema = z.object({
  cameraNodeId: z.string(),
  shotNumber: z.string().optional(),
  timeRangeLabel: z.string().optional(),
  usedByShots: z.array(z.string()).optional(),
  cameraStyleId: CameraMotionTypeSchema,
  label: z.string().optional(),
});
export type PromptHistoryCameraSnap = z.infer<typeof PromptHistoryCameraSnapSchema>;

export const PromptHistoryEntrySchema = z.object({
  version: z.number().int().min(1),
  savedAt: z.string(),
  author: z.string(),
  content: z.string(),
  reason: z.string().max(240).optional(),
  cameraSnapshot: z.array(PromptHistoryCameraSnapSchema).optional(),
});

export const TakeRecordSchema = z.object({
  takeId: z.string(),
  jobId: z.string(),
  createdAt: z.string(),
  mediaType: z.enum(["image", "video", "audio"]),
  filePath: z.string(),
  relativePath: z.string().optional(),
  httpUrl: z.string(),
  thumbPath: z.string().optional(),
  thumbUrl: z.string().optional(),
  durationSec: z.number().optional(),
  resolution: z.string().optional(),
  costUsd: z.number().nonnegative().optional(),
  costCredits: z.number().nonnegative().optional(),
  provider: z.string().optional(),
  modelId: z.string().optional(),
  externalRefs: ExternalRefsSchema,
  note: z.string().optional(),
  starred: z.boolean().default(false),
});
export type TakeRecord = z.infer<typeof TakeRecordSchema>;

export const AssetNodeDataSchema = z.object({
  label: z.string().default("參考素材"),
  assetId: z.string().optional(),
  assetRole: AssetRoleSchema.default("character"),
  assetCode: z.string().optional(),
  mediaType: z.enum(["image", "video", "audio"]).default("image"),
  filePath: z.string().default(""),
  httpUrl: z.string().optional(),
  externalRefs: ExternalRefsSchema,
});

export const NodeOriginMetaSchema = z
  .object({
    ideaId: z.string(),
    ideaTitle: z.string().optional(),
    clipId: z.string(),
    promptVersion: z.number().int().min(1),
    promptSha256: z.string().optional(),
  })
  .optional();
export type NodeOriginMeta = z.infer<typeof NodeOriginMetaSchema>;

export const PromptNodeDataSchema = z.object({
  label: z.string().default("提示詞"),
  content: z.string().default(""),
  sourceTag: z.string().default("手動微調"),
  shotIndex: z.number().int().positive().optional(),
  durationHintSec: z.number().positive().optional(),
  history: z.array(PromptHistoryEntrySchema).default([]),
  originMeta: NodeOriginMetaSchema,
});

export const ImageGenNodeDataSchema = z.object({
  label: z.string().default("生圖節點"),
  provider: ProviderIdSchema.default("venice"),
  presetId: z.string().default("venice.seedream_v5_5"),
  mode: z.enum(["text_to_image", "edit", "multi_edit", "upscale"]).default("text_to_image"),
  params: z.record(z.string(), z.unknown()).default({ aspect_ratio: "21:9", output_format: "png" }),
  latestJobId: z.string().optional(),
});

export const VideoGenNodeDataSchema = z.object({
  label: z.string().default("影片生成"),
  provider: ProviderIdSchema.default("venice"),
  presetId: z.string().default("venice.happywan_r2v"),
  params: z
    .record(z.string(), z.unknown())
    .default({
      duration: "10s",
      resolution: "480p",
      aspect_ratio: "21:9",
      audio: true,
    }),
  latestJobId: z.string().optional(),
  originMeta: NodeOriginMetaSchema,
});

export const CameraChangeRequestSchema = z.object({
  fromCameraStyleId: CameraMotionTypeSchema.optional(),
  toCameraStyleId: CameraMotionTypeSchema,
  note: z.string().max(400).optional(),
  requestedAt: z.string(),
  requestedBy: z.string().default("user"),
});
export type CameraChangeRequest = z.infer<typeof CameraChangeRequestSchema>;

export const CameraMotionNodeDataSchema = z.object({
  label: z.string().default("運鏡基準卡"),
  cameraStyleId: CameraMotionTypeSchema.default("static_locked_breathing"),
  shotNumber: z.string().optional(),
  timeRangeLabel: z.string().optional(),
  durationSec: z.number().positive().optional(),
  shotSize: z.string().optional(),
  cameraMoveSummary: z.string().default(""),
  feelingEffect: z.string().optional(),
  focalLengthHint: z.string().optional(),
  autoMatched: z.boolean().default(false),
  usedByShots: z.array(z.string()).default([]),
  appliedCameraStyleId: CameraMotionTypeSchema.optional(),
  pendingPromptSync: z.boolean().default(false),
  changeRequest: CameraChangeRequestSchema.optional(),
  lastSyncedAt: z.string().optional(),
  originMeta: NodeOriginMetaSchema,
});

export const ResultNodeDataSchema = z.object({
  label: z.string().default("結果與版本"),
  selectedTakeId: z.string().nullable().default(null),
  takes: z.array(TakeRecordSchema).default([]),
  originMeta: NodeOriginMetaSchema,
});

export const CanvasNodeSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("asset"),
    position: PositionSchema,
    data: AssetNodeDataSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("prompt"),
    position: PositionSchema,
    data: PromptNodeDataSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("camera_motion"),
    position: PositionSchema,
    data: CameraMotionNodeDataSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("image_gen"),
    position: PositionSchema,
    data: ImageGenNodeDataSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("video_gen"),
    position: PositionSchema,
    data: VideoGenNodeDataSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("result"),
    position: PositionSchema,
    data: ResultNodeDataSchema,
  }),
]);
export type CanvasNode = z.infer<typeof CanvasNodeSchema>;

export const EdgeTargetHandleSchema = z.enum([
  "prompt",
  "camera_ref",
  "first_frame",
  "end_frame",
  "ref_images",
  "ref_videos",
  "ref_audios",
  "takes_in",
]);
export type EdgeTargetHandle = z.infer<typeof EdgeTargetHandleSchema>;

export const CanvasEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().optional(),
  targetHandle: EdgeTargetHandleSchema.optional(),
  data: z
    .object({
      order: z.number().int().positive().optional(),
      label: z.string().optional(),
    })
    .optional(),
});
export type CanvasEdge = z.infer<typeof CanvasEdgeSchema>;

export const CanvasStateSchema = z.object({
  projectId: z.string(),
  episodeId: z.string().default("default"),
  revision: z.number().int().min(1),
  updatedAt: z.string(),
  updatedBy: z.string().default("system"),
  viewport: z
    .object({
      x: z.number().default(0),
      y: z.number().default(0),
      zoom: z.number().default(0.9),
    })
    .default({ x: 0, y: 0, zoom: 0.9 }),
  nodes: z.array(CanvasNodeSchema).default([]),
  edges: z.array(CanvasEdgeSchema).default([]),
});
export type CanvasState = z.infer<typeof CanvasStateSchema>;

export const PatchCanvasRequestSchema = z.object({
  expectedRevision: z.number().int().min(1),
  episodeId: z.string().optional(),
  updatedBy: z.string().optional(),
  changeReason: z.string().max(240).optional(),
  upsertNodes: z.array(CanvasNodeSchema).optional(),
  deleteNodeIds: z.array(z.string()).optional(),
  upsertEdges: z.array(CanvasEdgeSchema).optional(),
  deleteEdgeIds: z.array(z.string()).optional(),
  viewport: z
    .object({
      x: z.number(),
      y: z.number(),
      zoom: z.number(),
    })
    .optional(),
});
export type PatchCanvasRequest = z.infer<typeof PatchCanvasRequestSchema>;
