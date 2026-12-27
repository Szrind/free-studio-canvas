import { createHash } from "node:crypto";
import {
  CameraMotionTypeSchema,
  CanvasEdge,
  CanvasNode,
  CanvasState,
  StyleLibraryFile,
  inferCameraStyleId,
  parsePromptShotSegments,
  type CameraStylePreset,
  type ShotCameraBinding,
} from "@studio/shared";

export interface GeneratedCameraCards {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  matchedCount: number;
  segmentCount: number;
}

export function indexCameraStylesById(
  styleLib: StyleLibraryFile | null | undefined
): Map<string, CameraStylePreset> {
  const map = new Map<string, CameraStylePreset>();
  if (!styleLib?.cameraStyles) return map;
  for (const c of styleLib.cameraStyles) {
    map.set(c.id, c);
  }
  return map;
}

function buildShortSuffix(seed: string): string {
  return createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 10);
}

/**
 * 將一組標準 ShotCameraBinding 轉為畫布 06·CAM 運鏡基準卡節點與連至 promptNode 的 camera_ref 邊
 * 純視覺參考用途：jobRunner 會明確略過 camera_motion / camera_ref，絕不重複拼接進生片提示詞
 */
export function buildCameraNodesFromBindings(
  bindings: ShotCameraBinding[],
  promptNode: Extract<CanvasNode, { type: "prompt" }>,
  styleLib: StyleLibraryFile | null | undefined,
  options?: {
    idSuffix?: string;
    x?: number;
    startY?: number;
    stepY?: number;
  }
): GeneratedCameraCards {
  if (bindings.length === 0) {
    return { nodes: [], edges: [], matchedCount: 0, segmentCount: 0 };
  }

  const camMap = indexCameraStylesById(styleLib);
  const baseSuffix = options?.idSuffix || buildShortSuffix(`${promptNode.id}:${promptNode.data.content}`);
  const posX = options?.x ?? promptNode.position.x - 310;
  const startY = options?.startY ?? promptNode.position.y;
  const stepY = options?.stepY ?? 268;
  const useTwoCols = bindings.length > 3;
  const colGap = 280;

  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  let matchedCount = 0;

  bindings.forEach((b, idx) => {
    const preset = camMap.get(b.cameraStyleId);
    const shotTag = (b.shotNumber || `SH${String(idx + 1).padStart(2, "0")}`)
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 12) || `SH${String(idx + 1).padStart(2, "0")}`;
    const nodeId = `node_cam_${shotTag.toLowerCase()}_${baseSuffix}_${idx + 1}`;
    const timeRangeLabel = `${b.startSec}-${b.endSec}s`;
    const styleName = b.cameraStyleName || preset?.name || b.cameraStyleId;
    const usedByLabel = `${shotTag} (${timeRangeLabel})`;
    const col = useTwoCols ? idx % 2 : 0;
    const row = useTwoCols ? Math.floor(idx / 2) : idx;
    const cardX = useTwoCols ? (col === 0 ? posX - colGap : posX) : posX;
    const cardY = startY + row * stepY;
    if (!b.autoMatched) matchedCount++;

    nodes.push({
      id: nodeId,
      type: "camera_motion",
      position: { x: cardX, y: cardY },
      data: {
        label: `${shotTag} · ${styleName}`,
        cameraStyleId: b.cameraStyleId,
        shotNumber: shotTag,
        timeRangeLabel,
        durationSec: b.durationSec,
        shotSize: b.shotSize,
        cameraMoveSummary: b.cameraMoveSummary || preset?.physicalMovePrompt || "",
        feelingEffect: b.feelingEffect || preset?.feelingEffect,
        focalLengthHint: b.focalLengthHint || preset?.focalLengthHint,
        autoMatched: b.autoMatched,
        usedByShots: [usedByLabel],
        appliedCameraStyleId: b.cameraStyleId,
        pendingPromptSync: false,
        originMeta: promptNode.data.originMeta,
      },
    });

    edges.push({
      id: `edge_cam_${shotTag.toLowerCase()}_${baseSuffix}_${idx + 1}`,
      source: nodeId,
      target: promptNode.id,
      sourceHandle: "out",
      targetHandle: "camera_ref",
      data: {
        order: idx + 1,
        label: shotTag,
      },
    });
  });

  return {
    nodes,
    edges,
    matchedCount,
    segmentCount: bindings.length,
  };
}

/**
 * 掃描 promptNode 文字內容自動拆解各分鏡運鏡基準卡（供 REST auto-camera-cards 與 MCP upsert_nodes 兜底共用）
 */
export function buildCameraNodesForPrompt(
  promptNode: Extract<CanvasNode, { type: "prompt" }>,
  styleLib: StyleLibraryFile | null | undefined,
  options?: {
    onlyIfMultiShot?: boolean;
    idSuffix?: string;
    x?: number;
    startY?: number;
    stepY?: number;
  }
): GeneratedCameraCards {
  const parsed = parsePromptShotSegments(promptNode.data.content || "");
  if (parsed.segments.length === 0) {
    return { nodes: [], edges: [], matchedCount: 0, segmentCount: 0 };
  }
  if (options?.onlyIfMultiShot && !parsed.isMultiShot) {
    return { nodes: [], edges: [], matchedCount: 0, segmentCount: 0 };
  }

  const camMap = indexCameraStylesById(styleLib);
  const bindings: ShotCameraBinding[] = parsed.segments.map((seg) => {
    const preset = camMap.get(seg.cameraStyleId);
    return {
      shotNumber: seg.shotNumber,
      startSec: seg.startSec,
      endSec: seg.endSec,
      durationSec: seg.durationSec,
      shotSize: seg.shotSize,
      cameraStyleId: seg.cameraStyleId,
      cameraStyleName: preset?.name,
      cameraMoveSummary: seg.summary,
      feelingEffect: preset?.feelingEffect,
      focalLengthHint: preset?.focalLengthHint,
      autoMatched: !seg.matched,
    };
  });

  return buildCameraNodesFromBindings(bindings, promptNode, styleLib, {
    idSuffix: options?.idSuffix,
    x: options?.x,
    startY: options?.startY,
    stepY: options?.stepY,
  });
}

/**
 * 查詢畫布上某個 promptNode 已連入的 camera_motion 節點 ID 與邊 ID
 * 安全防護：若某張 camera_motion 同時被其他 prompt 節點共用，僅移除連往本 prompt 的邊，絕不誤刪共用節點
 */
export function findLinkedCameraCardsForPrompt(
  canvas: CanvasState,
  promptNodeId: string,
  excludedEdgeIds?: ReadonlySet<string>
): { cameraNodeIds: string[]; cameraEdgeIds: string[] } {
  const nodeMap = new Map(canvas.nodes.map((n) => [n.id, n]));
  const cameraEdgeIds: string[] = [];
  const candidateNodeIds = new Set<string>();

  for (const edge of canvas.edges) {
    if (excludedEdgeIds?.has(edge.id)) continue;
    if (edge.target !== promptNodeId) continue;
    const src = nodeMap.get(edge.source);
    if (edge.targetHandle === "camera_ref" || src?.type === "camera_motion") {
      cameraEdgeIds.push(edge.id);
      if (src?.type === "camera_motion") {
        candidateNodeIds.add(src.id);
      }
    }
  }

  const removableNodeIds = Array.from(candidateNodeIds).filter((camId) => {
    const stillUsedByOther = canvas.edges.some(
      (e) =>
        !excludedEdgeIds?.has(e.id) &&
        e.source === camId &&
        e.target !== promptNodeId
    );
    return !stillUsedByOther;
  });

  return {
    cameraNodeIds: removableNodeIds,
    cameraEdgeIds,
  };
}

/**
 * 依據 StoryboardShot 陣列建立 Clip 層級的 shotCameraBindings 陣列
 */
export function buildShotCameraBindingsFromShots(
  shots: ReadonlyArray<{
    shotId?: string;
    shotNumber: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    shotSize?: string;
    cameraStyleId?: string;
    cameraMoveSummary?: string;
    controlTags?: string[];
  }>,
  styleLib: StyleLibraryFile | null | undefined
): ShotCameraBinding[] {
  const camMap = indexCameraStylesById(styleLib);
  return shots.map((s) => {
    const parsedExplicit = CameraMotionTypeSchema.safeParse(s.cameraStyleId);
    const inferred = inferCameraStyleId(
      parsedExplicit.success
        ? parsedExplicit.data
        : `${s.cameraMoveSummary || ""} ${s.shotSize || ""} ${(s.controlTags || []).join(" ")}`
    );
    const styleId = inferred.cameraStyleId;
    const preset = camMap.get(styleId);
    return {
      shotId: s.shotId,
      shotNumber: s.shotNumber,
      startSec: s.startSec,
      endSec: s.endSec,
      durationSec: Math.max(0.5, s.durationSec),
      shotSize: s.shotSize,
      cameraStyleId: styleId,
      cameraStyleName: preset?.name,
      cameraMoveSummary: s.cameraMoveSummary || preset?.physicalMovePrompt || "",
      feelingEffect: preset?.feelingEffect,
      focalLengthHint: preset?.focalLengthHint,
      autoMatched: !parsedExplicit.success && !inferred.matched,
    };
  });
}

export interface PendingCameraChangeSummary {
  episodeId: string;
  episodeName?: string;
  cameraNodeId: string;
  cameraNodeLabel: string;
  promptNodeId?: string;
  promptNodeLabel?: string;
  shotNumber?: string;
  timeRangeLabel?: string;
  usedByShots: string[];
  fromCameraStyleId?: string;
  fromCameraStyleName?: string;
  toCameraStyleId: string;
  toCameraStyleName: string;
  note?: string;
  requestedAt: string;
  requestedBy: string;
}

/**
 * 掃描畫布中所有被使用者標注「待改提示詞」的 06·CAM 運鏡基準卡，彙整為 Agent 可直接執行的修改清單
 */
export function collectPendingCameraChanges(
  canvas: CanvasState,
  styleLib: StyleLibraryFile | null | undefined,
  episodeMeta?: { episodeId?: string; episodeName?: string }
): PendingCameraChangeSummary[] {
  const camMap = indexCameraStylesById(styleLib);
  const nodeMap = new Map(canvas.nodes.map((n) => [n.id, n]));
  const items: PendingCameraChangeSummary[] = [];

  for (const node of canvas.nodes) {
    if (node.type !== "camera_motion") continue;
    if (!node.data.pendingPromptSync) continue;

    const req = node.data.changeRequest;
    const toId = node.data.cameraStyleId || req?.toCameraStyleId;
    const fromId = req?.fromCameraStyleId || node.data.appliedCameraStyleId;
    const linkedEdge = canvas.edges.find(
      (e) =>
        e.source === node.id &&
        (e.targetHandle === "camera_ref" || nodeMap.get(e.target)?.type === "prompt")
    );
    const promptNode = linkedEdge ? nodeMap.get(linkedEdge.target) : undefined;
    const usedByShots =
      node.data.usedByShots && node.data.usedByShots.length > 0
        ? node.data.usedByShots
        : node.data.shotNumber
        ? [
            node.data.timeRangeLabel
              ? `${node.data.shotNumber} (${node.data.timeRangeLabel})`
              : node.data.shotNumber,
          ]
        : [];

    items.push({
      episodeId: episodeMeta?.episodeId || canvas.episodeId || "default",
      episodeName: episodeMeta?.episodeName,
      cameraNodeId: node.id,
      cameraNodeLabel: node.data.label,
      promptNodeId: promptNode?.id,
      promptNodeLabel: promptNode?.type === "prompt" ? promptNode.data.label : undefined,
      shotNumber: node.data.shotNumber,
      timeRangeLabel: node.data.timeRangeLabel,
      usedByShots,
      fromCameraStyleId: fromId,
      fromCameraStyleName: fromId ? camMap.get(fromId)?.name || fromId : undefined,
      toCameraStyleId: toId,
      toCameraStyleName: camMap.get(toId)?.name || toId,
      note: req?.note,
      requestedAt: req?.requestedAt || canvas.updatedAt,
      requestedBy: req?.requestedBy || "user",
    });
  }

  return items;
}
