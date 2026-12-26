import type {
  CanvasNode,
  CanvasState,
  ContinuityShotBrief,
  ContinuityTimeOfDay,
  JobContinuityContext,
  JobRecord,
  NodeOriginMeta,
  PromptPackPayload,
  StoryboardPayload,
  TakeRecord,
} from "@studio/shared";
import type { IdeaStore } from "./ideaStore.js";
import type { ProjectStore } from "./store.js";

export interface ContinuityResolverDeps {
  store: ProjectStore;
  ideaStore?: IdeaStore;
}

export interface ContinuityResolveCache {
  canvases?: Map<string, Promise<CanvasState | null>>;
  storyboards?: Map<string, Promise<StoryboardPayload | null>>;
  prompts?: Map<string, Promise<PromptPackPayload | null>>;
}

/** 僅允許靜態點陣圖副檔名（明確排除影片、音訊、SVG、HTML 與無副檔名路徑） */
const SAFE_RASTER_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const ENCODED_TRAVERSAL_OR_CONTROL_RE = /%(?:2e|2f|5c|00)/i;
const GENERIC_PROJECT_MEDIA_PREFIX_RE = /^\/api\/projects\/[^/?#]+\/media\//;
const RENOISE_MATERIAL_THUMB_PREFIX = "/api/renoise/material-thumb/";
const RENOISE_MATERIAL_REF_RE = /^(?:material:)?([1-9]\d{0,18})$/;

const NEGATED_ZH_RE =
  /(?:不要出現|不要有|不要|切勿|避免|禁止|沒有|並非|不是|無需)[\u4e00-\u9fff]{0,4}/g;
const NEGATED_EN_RE = /\b(?:no|not|without|avoid|never)\s+[a-z]{1,16}(?:\s+[a-z]{1,16})?/gi;

const NIGHT_RE =
  /夜景|深夜|黑夜|午夜|半夜|夜晚|夜間|夜空|星光|入夜|夜色|暗夜|月光|月夜|星夜|\b(?:night|nighttime|midnight|moonlight|moonlit|nocturnal)\b/i;
const GOLDEN_RE =
  /黃昏|傍晚|夕陽|落日|日落|殘陽|暮色|清晨|黎明|破曉|日出|晨曦|\b(?:sunset|dusk|twilight|golden\s+hour|sunrise|dawn|daybreak|blue\s+hour)\b/i;
const DAY_RE =
  /白天|白晝|日景|日間|正午|中午|烈日|大太陽|艷陽|晴空|晴朗(?!夜)|陽光|日光(?!燈)|上午|午後|\b(?:daytime|daylight|day\s+exterior|broad\s+daylight|noon|midday|sunny|sunlight|bright\s+sun|afternoon)\b/i;
const OVERCAST_RE =
  /陰天|陰沉|陰雨|暴雨|大雨|雨天|細雨|濃霧|大霧|迷霧|\b(?:overcast|cloudy|rainy|stormy|foggy|misty)\b/i;

const LIGHTING_MOTIFS: Array<{ re: RegExp; tagZh: string; tagEn: string }> = [
  { re: /霓虹|\bneon\b/i, tagZh: "霓虹", tagEn: "Neon" },
  {
    re: /燭光|燭火|火光|油燈|\b(?:candlelight|firelight|lantern)\b/i,
    tagZh: "火光/燭光",
    tagEn: "Firelight",
  },
  { re: /逆光|剪影|\b(?:backlight|backlit|silhouette)\b/i, tagZh: "逆光", tagEn: "Backlit" },
  {
    re: /冷光|冷色調|冷藍|\b(?:cold\s+light|cool\s+light|cyan\s+light)\b/i,
    tagZh: "冷光",
    tagEn: "Cool light",
  },
  {
    re: /暖光|暖色調|金光|\b(?:warm\s+light|amber\s+light|warm\s+glow)\b/i,
    tagZh: "暖光",
    tagEn: "Warm light",
  },
  {
    re: /雨夜|暴雨|大雨|細雨|濃霧|大霧|\b(?:rain|rainy|storm|fog|mist)\b/i,
    tagZh: "雨霧",
    tagEn: "Rain/Fog",
  },
];

const CJK_RE = /[\u4e00-\u9fff]/;

function safeDecodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/**
 * 嚴格靜態點陣圖網址白名單過濾器：
 * - 同源僅放行 `/api/projects/<expectedProjectId>/media/...`（無 query/hash、無編碼穿越、解碼後以點陣圖副檔名結尾）
 * - 外部僅放行無帳密之 `http(s)://` 且解碼後路徑以靜態點陣圖副檔名結尾（排除影片、SVG、HTML、data:、javascript:）
 */
export function sanitizeSafeThumbUrl(
  raw?: string | null,
  expectedProjectId?: string
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return undefined;
  if (/[\x00-\x1f\x7f<>'"\\]/.test(trimmed)) return undefined;
  if (ENCODED_TRAVERSAL_OR_CONTROL_RE.test(trimmed)) return undefined;

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("..") || /[?#]/.test(trimmed)) {
      return undefined;
    }
    if (trimmed.startsWith(RENOISE_MATERIAL_THUMB_PREFIX)) {
      const rest = trimmed.slice(RENOISE_MATERIAL_THUMB_PREFIX.length);
      if (!rest || rest.includes("/")) return undefined;
      const decodedRef = safeDecodePath(rest);
      if (!decodedRef || decodedRef.includes("/") || decodedRef.includes("\\")) {
        return undefined;
      }
      const m = decodedRef.match(RENOISE_MATERIAL_REF_RE);
      if (!m) return undefined;
      return `${RENOISE_MATERIAL_THUMB_PREFIX}${encodeURIComponent(`material:${m[1]}`)}`;
    }
    if (expectedProjectId) {
      const prefix = `/api/projects/${encodeURIComponent(expectedProjectId)}/media/`;
      if (!trimmed.startsWith(prefix)) return undefined;
    } else if (!GENERIC_PROJECT_MEDIA_PREFIX_RE.test(trimmed)) {
      return undefined;
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed, "http://local.invalid");
    } catch {
      return undefined;
    }
    if (parsed.origin !== "http://local.invalid") return undefined;
    const decodedPath = safeDecodePath(parsed.pathname);
    if (!decodedPath || decodedPath.includes("..") || /[\x00-\x1f\x7f\\]/.test(decodedPath)) {
      return undefined;
    }
    if (!SAFE_RASTER_IMAGE_EXT_RE.test(decodedPath)) return undefined;
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  if (parsed.username || parsed.password) return undefined;

  const decodedPath = safeDecodePath(parsed.pathname);
  if (!decodedPath || decodedPath.includes("..") || /[\x00-\x1f\x7f\\]/.test(decodedPath)) {
    return undefined;
  }
  if (!SAFE_RASTER_IMAGE_EXT_RE.test(decodedPath)) return undefined;
  return parsed.toString();
}

/**
 * 將任意長提示詞或分鏡文字正規化為單行精簡摘要
 */
export function compactText(raw?: string | null, maxLen = 140): string {
  if (!raw) return "";
  const cleaned = String(raw)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * 免費零 LLM 時間段與光影線索解析（支援中英雙語，避開否定詞與日光燈／晴朗夜空誤判）
 */
export function analyzeLighting(
  text: string,
  explicitHint?: string
): { timeOfDay: ContinuityTimeOfDay; lightingHint?: string } {
  const combined = [explicitHint || "", text || ""].filter(Boolean).join(" ");
  if (!combined.trim()) {
    return { timeOfDay: "unknown" };
  }

  const positive = combined
    .replace(NEGATED_ZH_RE, " ")
    .replace(NEGATED_EN_RE, " ");

  const hasNight = NIGHT_RE.test(positive);
  const hasDay = DAY_RE.test(positive);
  const hasGolden = GOLDEN_RE.test(positive);
  const hasOvercast = OVERCAST_RE.test(positive);

  let timeOfDay: ContinuityTimeOfDay = "unknown";
  if (hasDay && hasNight) {
    // 同時提及日與夜（例如跨時段敘述），寧缺勿濫避免誤報跳戲
    timeOfDay = "unknown";
  } else if (hasNight) {
    timeOfDay = "night";
  } else if (hasDay) {
    timeOfDay = "day";
  } else if (hasGolden) {
    timeOfDay = "golden_hour";
  } else if (hasOvercast) {
    timeOfDay = "overcast";
  }

  const preferZh = CJK_RE.test(combined);
  const explicitClean = compactText(explicitHint, 42);
  if (explicitClean) {
    return { timeOfDay, lightingHint: explicitClean };
  }

  const motifs: string[] = [];
  for (const m of LIGHTING_MOTIFS) {
    if (m.re.test(positive)) {
      motifs.push(preferZh ? m.tagZh : m.tagEn);
      if (motifs.length >= 2) break;
    }
  }

  return {
    timeOfDay,
    ...(motifs.length > 0 ? { lightingHint: motifs.join(" · ") } : {}),
  };
}

function isOppositeDayNight(a?: ContinuityTimeOfDay, b?: ContinuityTimeOfDay): boolean {
  return (a === "day" && b === "night") || (a === "night" && b === "day");
}

function computeLightingShiftWarning(
  prev: ContinuityShotBrief | null,
  current: ContinuityShotBrief | null,
  next: ContinuityShotBrief | null
): boolean {
  if (!current) return false;
  return (
    isOppositeDayNight(prev?.timeOfDay, current.timeOfDay) ||
    isOppositeDayNight(current.timeOfDay, next?.timeOfDay)
  );
}

function pickTakeStaticThumb(
  takes: TakeRecord[] | undefined,
  selectedTakeId: string | null | undefined,
  projectId: string
): string | undefined {
  if (!Array.isArray(takes) || takes.length === 0) return undefined;
  const chosen =
    (selectedTakeId ? takes.find((t) => t.takeId === selectedTakeId) : undefined) ??
    takes[takes.length - 1];
  if (!chosen) return undefined;
  return sanitizeSafeThumbUrl(
    chosen.thumbUrl || (chosen.mediaType === "image" ? chosen.httpUrl : undefined),
    projectId
  );
}

function parseShotNumberFromText(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/(?:\b(?:shot|sh)\s*#?0*(\d{1,3})\b|第\s*0*(\d{1,3})\s*鏡)/i);
  if (!m) return undefined;
  const num = Number.parseInt(m[1] || m[2] || "", 10);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

interface CanvasProducerUnit {
  node: Extract<CanvasNode, { type: "image_gen" | "video_gen" }>;
  promptText: string;
  shotIndex?: number;
  originMeta?: NodeOriginMeta;
  renderedThumbUrl?: string;
  inputThumbUrl?: string;
  upstreamSameTypeIds: string[];
  downstreamSameTypeIds: string[];
}

function buildProducerIndex(
  canvas: CanvasState,
  projectId: string
): {
  units: CanvasProducerUnit[];
  byId: Map<string, CanvasProducerUnit>;
} {
  const nodesArr = Array.isArray(canvas.nodes) ? canvas.nodes : [];
  const edgesArr = Array.isArray(canvas.edges) ? canvas.edges : [];
  const nodeMap = new Map(nodesArr.map((n) => [n.id, n]));

  // 建立 resultNodeId -> producerNodeId 反查表（支援 producer -> result -> nextProducer 串接識別）
  const resultOwner = new Map<string, Extract<CanvasNode, { type: "image_gen" | "video_gen" }>>();
  const producerResultMap = new Map<string, Extract<CanvasNode, { type: "result" }>>();
  for (const edge of edgesArr) {
    if (edge.source === edge.target) continue;
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (
      src &&
      (src.type === "image_gen" || src.type === "video_gen") &&
      dst &&
      dst.type === "result"
    ) {
      if (!producerResultMap.has(src.id)) {
        producerResultMap.set(src.id, dst);
      }
      if (!resultOwner.has(dst.id)) {
        resultOwner.set(dst.id, src);
      }
    }
  }

  const units: CanvasProducerUnit[] = [];
  const byId = new Map<string, CanvasProducerUnit>();

  // 遍歷去重後的 nodeMap.values()，防止磁碟異常含重複 node.id 造成本鏡被誤選為鄰鏡
  for (const node of nodeMap.values()) {
    if (node.type !== "image_gen" && node.type !== "video_gen") continue;

    const incomingEdges = edgesArr
      .filter((e) => e.target === node.id)
      .sort((a, b) => (a.data?.order ?? 999) - (b.data?.order ?? 999));

    const promptParts: string[] = [];
    let shotIndex: number | undefined;
    let promptOriginMeta: NodeOriginMeta | undefined;
    let firstFrameThumb: string | undefined;
    let refImageThumb: string | undefined;
    const upstreamSameTypeSet = new Set<string>();

    for (const edge of incomingEdges) {
      const src = nodeMap.get(edge.source);
      // 嚴格略過自環邊（source === target），防止本鏡被選為 prev/next
      if (!src || src.id === node.id) continue;

      if (src.type === "prompt" || edge.targetHandle === "prompt") {
        if (src.type === "prompt") {
          if (src.data.content) promptParts.push(src.data.content);
          if (shotIndex === undefined && typeof src.data.shotIndex === "number") {
            shotIndex = src.data.shotIndex;
          }
          if (!promptOriginMeta && src.data.originMeta) {
            promptOriginMeta = src.data.originMeta;
          }
        }
        continue;
      }

      // 偵測同類型直接串接（含透過 result 節點串接，皆排除自我迴圈）
      if (src.type === node.type && src.id !== node.id) {
        upstreamSameTypeSet.add(src.id);
      } else if (src.type === "result") {
        const owner = resultOwner.get(src.id);
        if (owner && owner.id !== node.id && owner.type === node.type) {
          upstreamSameTypeSet.add(owner.id);
        }
      }

      // 提取靜態參考圖／首幀縮圖（嚴禁影片檔與跨專案 URL；支援 Renoise @material 零扣費快取縮圖代理）
      let candidateThumb: string | undefined;
      if (src.type === "asset" && src.data.mediaType === "image") {
        candidateThumb = sanitizeSafeThumbUrl(src.data.httpUrl, projectId);
        if (!candidateThumb) {
          const matRaw = src.data.externalRefs?.renoiseMaterialId?.trim();
          const matMatch = matRaw ? matRaw.match(RENOISE_MATERIAL_REF_RE) : null;
          if (matMatch) {
            candidateThumb = `${RENOISE_MATERIAL_THUMB_PREFIX}${encodeURIComponent(
              `material:${matMatch[1]}`
            )}`;
          }
        }
      } else if (src.type === "result") {
        candidateThumb = pickTakeStaticThumb(src.data.takes, src.data.selectedTakeId, projectId);
      } else if (src.type === "image_gen" || src.type === "video_gen") {
        const resNode = producerResultMap.get(src.id);
        if (resNode) {
          candidateThumb = pickTakeStaticThumb(
            resNode.data.takes,
            resNode.data.selectedTakeId,
            projectId
          );
        }
      }

      if (candidateThumb) {
        if (edge.targetHandle === "first_frame" && !firstFrameThumb) {
          firstFrameThumb = candidateThumb;
        } else if (!refImageThumb) {
          refImageThumb = candidateThumb;
        }
      }
    }

    const resNode = producerResultMap.get(node.id);
    const renderedThumbUrl = resNode
      ? pickTakeStaticThumb(resNode.data.takes, resNode.data.selectedTakeId, projectId)
      : undefined;

    const originMeta =
      (node.type === "video_gen" ? node.data.originMeta : undefined) ??
      promptOriginMeta ??
      resNode?.data.originMeta;

    if (shotIndex === undefined) {
      shotIndex = parseShotNumberFromText(node.data.label);
    }

    const unit: CanvasProducerUnit = {
      node,
      promptText: promptParts.join("\n\n"),
      shotIndex,
      originMeta,
      renderedThumbUrl,
      inputThumbUrl: firstFrameThumb || refImageThumb,
      upstreamSameTypeIds: Array.from(upstreamSameTypeSet),
      downstreamSameTypeIds: [],
    };
    units.push(unit);
    byId.set(node.id, unit);
  }

  for (const unit of units) {
    for (const upId of unit.upstreamSameTypeIds) {
      if (upId === unit.node.id) continue;
      const up = byId.get(upId);
      if (up && !up.downstreamSameTypeIds.includes(unit.node.id)) {
        up.downstreamSameTypeIds.push(unit.node.id);
      }
    }
  }

  return { units, byId };
}

/**
 * 依畫布視覺閱讀順序排序（相近 Y 座標 ≤ 140px 歸為同列由左到右，否則由上到下）
 */
function sortUnitsByCanvasReadingOrder(units: CanvasProducerUnit[]): CanvasProducerUnit[] {
  const byY = [...units].sort(
    (a, b) =>
      a.node.position.y - b.node.position.y ||
      a.node.position.x - b.node.position.x ||
      a.node.id.localeCompare(b.node.id)
  );
  const rows: Array<{ anchorY: number; items: CanvasProducerUnit[] }> = [];
  for (const u of byY) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(u.node.position.y - lastRow.anchorY) <= 140) {
      lastRow.items.push(u);
    } else {
      rows.push({ anchorY: u.node.position.y, items: [u] });
    }
  }
  const ordered: CanvasProducerUnit[] = [];
  for (const row of rows) {
    row.items.sort(
      (a, b) => a.node.position.x - b.node.position.x || a.node.id.localeCompare(b.node.id)
    );
    ordered.push(...row.items);
  }
  return ordered;
}

function buildBriefFromCanvasUnit(
  unit: CanvasProducerUnit,
  role: "prev" | "current" | "next",
  overridePrompt?: string
): ContinuityShotBrief {
  const rawPrompt = overridePrompt || unit.promptText || unit.node.data.label || "";
  const summary = compactText(rawPrompt, 140);
  const { timeOfDay, lightingHint } = analyzeLighting(rawPrompt);

  let thumbUrl: string | undefined;
  let status: ContinuityShotBrief["status"];
  if (role === "current") {
    thumbUrl = unit.inputThumbUrl || unit.renderedThumbUrl;
    status = "pending";
  } else if (unit.renderedThumbUrl) {
    thumbUrl = unit.renderedThumbUrl;
    status = "rendered";
  } else if (unit.inputThumbUrl) {
    thumbUrl = unit.inputThumbUrl;
    status = "reference";
  } else {
    status = "planned";
  }

  const shotNumber =
    typeof unit.shotIndex === "number"
      ? `Shot ${unit.shotIndex}`
      : unit.originMeta?.clipId
      ? compactText(unit.originMeta.clipId, 28)
      : undefined;

  return {
    label: compactText(unit.node.data.label || unit.node.id, 48),
    ...(shotNumber ? { shotNumber } : {}),
    ...(unit.originMeta?.clipId ? { clipId: compactText(unit.originMeta.clipId, 28) } : {}),
    nodeId: unit.node.id,
    ...(thumbUrl ? { thumbUrl } : {}),
    promptSummary: summary,
    ...(lightingHint ? { lightingHint } : {}),
    timeOfDay,
    status,
  };
}

function pickStoryboardClipKeyframeThumb(
  storyboard: StoryboardPayload | null,
  clipId: string,
  projectId: string
): string | undefined {
  if (!storyboard || !Array.isArray(storyboard.shots)) return undefined;
  const shots = storyboard.shots.filter((s) => s && s.clipId === clipId);
  for (const shot of shots) {
    if (!Array.isArray(shot.keyframes) || shot.keyframes.length === 0) continue;
    const picked =
      (shot.selectedKeyframeId
        ? shot.keyframes.find((k) => k?.keyframeId === shot.selectedKeyframeId)
        : undefined) ?? shot.keyframes[shot.keyframes.length - 1];
    const safeUrl = sanitizeSafeThumbUrl(picked?.httpUrl, projectId);
    if (safeUrl) return safeUrl;
  }
  return undefined;
}

function summarizeStoryboardClip(
  storyboard: StoryboardPayload | null,
  prompts: PromptPackPayload | null,
  clipId: string
): {
  title: string;
  shotNumber?: string;
  summaryText: string;
  shotLightingBurst?: string;
  styleBibleLighting?: string;
} {
  const sbClips = Array.isArray(storyboard?.clips) ? storyboard.clips : [];
  const sbShots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
  const prmClips = Array.isArray(prompts?.clips) ? prompts.clips : [];

  const sbClip = sbClips.find((c) => c && c.clipId === clipId);
  const prmClip = prmClips.find((c) => c && c.clipId === clipId);
  const shots = sbShots.filter((s) => s && s.clipId === clipId);

  const title = sbClip?.title || prmClip?.title || clipId;
  let shotNumber: string | undefined;
  if (shots.length === 1 && shots[0]?.shotNumber) {
    shotNumber = compactText(shots[0].shotNumber, 24);
  } else if (shots.length > 1 && shots[0]?.shotNumber && shots[shots.length - 1]?.shotNumber) {
    shotNumber = compactText(`${shots[0].shotNumber}–${shots[shots.length - 1].shotNumber}`, 28);
  }

  const shotLines = shots
    .map((s) => [s.openingFrame, s.mainAction, s.endState].filter(Boolean).join(" "))
    .filter(Boolean);

  const summaryText =
    prmClip?.compiledPrompt ||
    shotLines.join(" / ") ||
    sbClip?.title ||
    clipId;

  const lightingBurst = shots
    .map((s) => (typeof s.lightingBurst === "string" ? s.lightingBurst.trim() : ""))
    .find((v): v is string => Boolean(v));

  const styleDir =
    typeof storyboard?.styleBible?.lightingDirection === "string"
      ? storyboard.styleBible.lightingDirection.trim()
      : "";

  return {
    title,
    shotNumber,
    summaryText,
    shotLightingBurst: lightingBurst || undefined,
    styleBibleLighting: styleDir || undefined,
  };
}

function getCachedCanvas(
  store: ProjectStore,
  projectId: string,
  episodeId: string,
  cache: ContinuityResolveCache
): Promise<CanvasState | null> {
  const map = (cache.canvases ??= new Map());
  const key = `${projectId}:${episodeId}`;
  const existing = map.get(key);
  if (existing) return existing;
  const promise = store.getCanvas(projectId, episodeId).catch(() => null);
  map.set(key, promise);
  return promise;
}

async function getCachedIdeaVersions(
  ideaStore: IdeaStore,
  projectId: string,
  ideaId: string,
  cache: ContinuityResolveCache
): Promise<{ storyboard: StoryboardPayload | null; prompts: PromptPackPayload | null }> {
  const sbMap = (cache.storyboards ??= new Map());
  const prmMap = (cache.prompts ??= new Map());
  const key = `${projectId}:${ideaId}`;

  let sbPromise = sbMap.get(key);
  if (!sbPromise) {
    sbPromise = ideaStore
      .getStageVersion<StoryboardPayload>(projectId, ideaId, "storyboard")
      .then((ver) => ver?.data ?? null)
      .catch(() => null);
    sbMap.set(key, sbPromise);
  }

  let prmPromise = prmMap.get(key);
  if (!prmPromise) {
    prmPromise = ideaStore
      .getStageVersion<PromptPackPayload>(projectId, ideaId, "prompts")
      .then((ver) => ver?.data ?? null)
      .catch(() => null);
    prmMap.set(key, prmPromise);
  }

  const [storyboard, prompts] = await Promise.all([sbPromise, prmPromise]);
  return { storyboard, prompts };
}

/**
 * 免費唯讀計算單一待審核任務的前後兩鏡連戲上下文（嚴禁觸發任何外部 API 呼叫；異常時安全降級絕不干擾主流程）
 */
export async function resolveJobContinuityContext(
  deps: ContinuityResolverDeps,
  projectId: string,
  job: Partial<JobRecord>,
  cache: ContinuityResolveCache = {}
): Promise<JobContinuityContext> {
  const fallbackPrompt =
    typeof job.quoteSnapshot?.resolvedPrompt === "string"
      ? job.quoteSnapshot.resolvedPrompt
      : "";
  const fallbackLighting = analyzeLighting(fallbackPrompt);
  const fallbackCurrent: ContinuityShotBrief | null = job.nodeId
    ? {
        label: compactText(job.nodeId, 48),
        nodeId: job.nodeId,
        promptSummary: compactText(fallbackPrompt, 140),
        ...(fallbackLighting.lightingHint ? { lightingHint: fallbackLighting.lightingHint } : {}),
        timeOfDay: fallbackLighting.timeOfDay,
        status: "pending",
      }
    : null;

  const fallbackResult: JobContinuityContext = {
    source: "none",
    prev: null,
    current: fallbackCurrent,
    next: null,
    lightingShiftWarning: false,
  };

  if (!job.nodeId) return fallbackResult;

  try {
    let episodeId: string;
    try {
      episodeId = job.episodeId
        ? deps.store.normalizeEpisodeId(job.episodeId)
        : await deps.store.findEpisodeForNode(projectId, job.nodeId);
    } catch {
      return fallbackResult;
    }

    const canvas = await getCachedCanvas(deps.store, projectId, episodeId, cache);
    if (!canvas) return fallbackResult;

    const { units, byId } = buildProducerIndex(canvas, projectId);
    const targetUnit = byId.get(job.nodeId);
    if (!targetUnit) return fallbackResult;

    const currentPromptText = fallbackPrompt || targetUnit.promptText;

    // === 路徑 1：來自想法演變（originMeta.ideaId + clipId）===
    if (targetUnit.originMeta?.ideaId && targetUnit.originMeta?.clipId && deps.ideaStore) {
      const { ideaId, clipId } = targetUnit.originMeta;
      const { storyboard, prompts } = await getCachedIdeaVersions(
        deps.ideaStore,
        projectId,
        ideaId,
        cache
      );
      const sbClips = Array.isArray(storyboard?.clips) ? storyboard.clips : [];
      const prmClips = Array.isArray(prompts?.clips) ? prompts.clips : [];
      const rawClipIds =
        sbClips.length > 0
          ? sbClips.map((c) => c?.clipId).filter((x): x is string => typeof x === "string" && x.length > 0)
          : prmClips
              .map((c) => c?.clipId)
              .filter((x): x is string => typeof x === "string" && x.length > 0);
      // 去重防止異常分鏡含重複 clipId 把本鏡自己選成鄰鏡
      const clipOrder = Array.from(new Set(rawClipIds));
      const clipIdx = clipOrder.indexOf(clipId);

      if (clipIdx >= 0) {
        const findCanvasUnitForClip = (cid: string): CanvasProducerUnit | undefined => {
          if (cid === clipId) return targetUnit;
          return (
            units.find(
              (u) =>
                u.node.id !== targetUnit.node.id &&
                u.originMeta?.ideaId === ideaId &&
                u.originMeta?.clipId === cid &&
                u.node.type === targetUnit.node.type
            ) ??
            units.find(
              (u) =>
                u.node.id !== targetUnit.node.id &&
                u.originMeta?.ideaId === ideaId &&
                u.originMeta?.clipId === cid
            )
          );
        };

        const buildIdeaClipBrief = (
          cid: string,
          role: "prev" | "current" | "next"
        ): ContinuityShotBrief => {
          const cUnit = findCanvasUnitForClip(cid);
          const sbInfo = summarizeStoryboardClip(storyboard, prompts, cid);
          const kfThumb = pickStoryboardClipKeyframeThumb(storyboard, cid, projectId);
          const rawText =
            role === "current"
              ? currentPromptText || sbInfo.summaryText
              : cUnit?.promptText || sbInfo.summaryText;
          let { timeOfDay, lightingHint } = analyzeLighting(rawText, sbInfo.shotLightingBurst);
          if (timeOfDay === "unknown" && !lightingHint && sbInfo.styleBibleLighting) {
            const fallbackStyle = analyzeLighting(
              sbInfo.styleBibleLighting,
              sbInfo.styleBibleLighting
            );
            timeOfDay = fallbackStyle.timeOfDay;
            lightingHint = fallbackStyle.lightingHint;
          }

          let thumbUrl: string | undefined;
          let status: ContinuityShotBrief["status"];
          if (role === "current") {
            thumbUrl = cUnit?.inputThumbUrl || kfThumb || cUnit?.renderedThumbUrl;
            status = "pending";
          } else if (cUnit?.renderedThumbUrl) {
            thumbUrl = cUnit.renderedThumbUrl;
            status = "rendered";
          } else if (kfThumb) {
            thumbUrl = kfThumb;
            status = "keyframe";
          } else if (cUnit?.inputThumbUrl) {
            thumbUrl = cUnit.inputThumbUrl;
            status = "reference";
          } else {
            status = "planned";
          }

          return {
            label: compactText(sbInfo.title || cUnit?.node.data.label || cid, 48),
            ...(sbInfo.shotNumber ? { shotNumber: sbInfo.shotNumber } : {}),
            clipId: compactText(cid, 28),
            ...(cUnit ? { nodeId: cUnit.node.id } : {}),
            ...(thumbUrl ? { thumbUrl } : {}),
            promptSummary: compactText(rawText, 140),
            ...(lightingHint ? { lightingHint } : {}),
            timeOfDay,
            status,
          };
        };

        const prevClipId = clipIdx > 0 ? clipOrder[clipIdx - 1] : undefined;
        const nextClipId = clipIdx + 1 < clipOrder.length ? clipOrder[clipIdx + 1] : undefined;
        const prevBrief =
          prevClipId && prevClipId !== clipId ? buildIdeaClipBrief(prevClipId, "prev") : null;
        const currentBrief = buildIdeaClipBrief(clipId, "current");
        const nextBrief =
          nextClipId && nextClipId !== clipId && nextClipId !== prevClipId
            ? buildIdeaClipBrief(nextClipId, "next")
            : null;

        return {
          source: "storyboard",
          prev: prevBrief,
          current: currentBrief,
          next: nextBrief,
          lightingShiftWarning: computeLightingShiftWarning(prevBrief, currentBrief, nextBrief),
        };
      }
    }

    // === 路徑 2：畫布同類型顯式串接（prev -> result -> current -> result -> next）＋ 同類型鏡次／視覺順序 ===
    const sameTypePeers = units.filter((u) => u.node.type === targetUnit.node.type);
    const peersWithShotIndex = sameTypePeers.filter((u) => typeof u.shotIndex === "number");
    const isReplicationOrder =
      typeof targetUnit.shotIndex === "number" && peersWithShotIndex.length >= 2;

    const orderedPeers = isReplicationOrder
      ? [...sameTypePeers].sort((a, b) => {
          const ai = a.shotIndex ?? Number.MAX_SAFE_INTEGER;
          const bi = b.shotIndex ?? Number.MAX_SAFE_INTEGER;
          if (ai !== bi) return ai - bi;
          return (
            a.node.position.y - b.node.position.y ||
            a.node.position.x - b.node.position.x ||
            a.node.id.localeCompare(b.node.id)
          );
        })
      : sortUnitsByCanvasReadingOrder(sameTypePeers);

    const peerIdx = orderedPeers.findIndex((u) => u.node.id === targetUnit.node.id);
    const chainPrevId = targetUnit.upstreamSameTypeIds.find((id) => id !== targetUnit.node.id);
    const chainNextId = targetUnit.downstreamSameTypeIds.find((id) => id !== targetUnit.node.id);
    const chainPrevUnit = chainPrevId ? byId.get(chainPrevId) : undefined;
    const chainNextUnit = chainNextId ? byId.get(chainNextId) : undefined;

    let prevUnit =
      chainPrevUnit ?? (peerIdx > 0 ? orderedPeers[peerIdx - 1] : undefined);
    let nextUnit =
      chainNextUnit ??
      (peerIdx >= 0 && peerIdx + 1 < orderedPeers.length
        ? orderedPeers[peerIdx + 1]
        : undefined);

    // 兜底保護：絕不將本鏡自己或重複節點選為 prev / next
    if (prevUnit && prevUnit.node.id === targetUnit.node.id) prevUnit = undefined;
    if (nextUnit && nextUnit.node.id === targetUnit.node.id) nextUnit = undefined;
    if (nextUnit && prevUnit && nextUnit.node.id === prevUnit.node.id) {
      nextUnit = undefined;
    }

    const prevBrief = prevUnit ? buildBriefFromCanvasUnit(prevUnit, "prev") : null;
    const currentBrief = buildBriefFromCanvasUnit(targetUnit, "current", currentPromptText);
    const nextBrief = nextUnit ? buildBriefFromCanvasUnit(nextUnit, "next") : null;

    const source: JobContinuityContext["source"] =
      chainPrevUnit || chainNextUnit
        ? "canvas_chain"
        : isReplicationOrder
        ? "replication"
        : prevBrief || nextBrief
        ? "canvas_order"
        : "none";

    return {
      source,
      prev: prevBrief,
      current: currentBrief,
      next: nextBrief,
      lightingShiftWarning: computeLightingShiftWarning(prevBrief, currentBrief, nextBrief),
    };
  } catch {
    return fallbackResult;
  }
}

/**
 * 批次為待審核任務附掛最新連戲上下文（請求級 Promise 合併快取避免重複讀碟，絕不修改磁碟 JSON）
 */
export async function enrichJobsWithContinuity(
  deps: ContinuityResolverDeps,
  projectId: string,
  jobs: JobRecord[],
  seed?: { episodeId?: string; canvas?: CanvasState }
): Promise<JobRecord[]> {
  if (jobs.length === 0) return [];
  const cache: ContinuityResolveCache = {};
  if (seed?.episodeId && seed?.canvas) {
    cache.canvases = new Map([[`${projectId}:${seed.episodeId}`, Promise.resolve(seed.canvas)]]);
  }
  return Promise.all(
    jobs.map(async (job) => {
      const continuityContext = await resolveJobContinuityContext(deps, projectId, job, cache);
      return { ...job, continuityContext };
    })
  );
}

const TIME_OF_DAY_ZH: Record<ContinuityTimeOfDay, string> = {
  day: "日景",
  night: "夜景",
  golden_hour: "晨昏",
  overcast: "陰雨",
  unknown: "",
};

/**
 * 專供 Telegram / Webhook 核准通知使用的精簡前後鏡文字行（嚴格清理換行與截斷，防止超長或格式破壞）
 */
export function formatApprovalContinuityLines(
  continuity?: JobContinuityContext | null
): string[] {
  if (!continuity) return [];
  const lines: string[] = [];

  const formatSlot = (prefix: string, brief: ContinuityShotBrief | null) => {
    if (!brief) return;
    const rawTag = compactText(brief.shotNumber || brief.clipId || brief.label, 24).replace(
      /[\[\]]/g,
      ""
    );
    const lightingTag = brief.lightingHint
      ? compactText(brief.lightingHint, 18).replace(/[\[\]]/g, "")
      : "";
    const tagParts = [
      rawTag,
      brief.timeOfDay ? TIME_OF_DAY_ZH[brief.timeOfDay] : "",
      lightingTag,
    ].filter(Boolean);
    const tag = tagParts.length > 0 ? `[${tagParts.join("｜")}]` : "";
    const summary = compactText(brief.promptSummary || brief.label, 52);
    lines.push(`${prefix}${tag ? ` ${tag}` : ""}：${summary || "（無摘要）"}`);
  };

  formatSlot("◀ 上一鏡", continuity.prev);
  formatSlot("▶ 下一鏡", continuity.next);
  if (continuity.lightingShiftWarning) {
    lines.push("⚡ 連戲提醒：相鄰鏡次日夜／光影有變化，核准前請確認");
  }
  return lines;
}
