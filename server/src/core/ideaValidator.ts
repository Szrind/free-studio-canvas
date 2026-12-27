import { createHash, randomUUID } from "node:crypto";
import {
  AgentEngineId,
  AssetRecord,
  CameraMotionTypeSchema,
  CompiledClipPrompt,
  CompiledClipPromptSchema,
  ContinuityConflictAlert,
  IdeaGenerationMode,
  IdeaPlatform,
  IdeaStyleBibleSchema,
  IdeaVideoEngine,
  ImageAspectRatio,
  ImageAspectRatioSchema,
  LoadedSkillMeta,
  Manifest,
  PromptCanvasBinding,
  PromptLintIssue,
  RevisionPatchOp,
  RevisionPatchOpSchema,
  RevisionProposal,
  RevisionProposalSchema,
  ShotCameraBinding,
  ShotDialogueLine,
  ShotMatchedAsset,
  ShotRiskFlag,
  StoryboardClip,
  StoryboardClipSchema,
  StoryboardPayload,
  StoryboardPayloadSchema,
  StoryboardShot,
  StoryboardShotSchema,
  StudioError,
  inferCameraStyleId,
} from "@studio/shared";

/**
 * 三階 JSON 抽取器（相容 <<<STUDIO_JSON_START>>>、Markdown code fence、與 AGY --json-schema 裸 JSON）
 */
export function extractStructuredJson(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("模型輸出為空，無法抽取 JSON");
  }

  // 1. 專屬標記殼
  const markerMatch = trimmed.match(
    /<<<STUDIO_JSON_START>>>([\s\S]*?)<<<STUDIO_JSON_END>>>/
  );
  if (markerMatch && markerMatch[1]) {
    return JSON.parse(markerMatch[1].trim());
  }

  // 2. Markdown json code fence
  const fenceMatches = Array.from(
    trimmed.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)```/gi)
  );
  for (let i = fenceMatches.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(fenceMatches[i][1].trim());
    } catch {
      // 繼續嘗試
    }
  }

  // 3. 直接 JSON.parse 或擷取最外層 {...}
  try {
    return JSON.parse(trimmed);
  } catch {
    const first = trimmed.indexOf("{");
    const last = trimmed.lastIndexOf("}");
    if (first >= 0 && last > first) {
      return JSON.parse(trimmed.slice(first, last + 1));
    }
    throw new Error("無法從模型回覆中解析出合法 JSON 結構");
  }
}

export function mapEngineToPresetId(
  engine: IdeaVideoEngine,
  platform: IdeaPlatform,
  mode: IdeaGenerationMode
): string {
  if (platform === "renoise") {
    if (engine === "happywan") return "renoise.happywan_cn";
    if (engine === "seedance_2_5_flash" || engine === "seedance_2_5_std") {
      return "renoise.seedance_2_5_flash_cn";
    }
    return "renoise.wan_3_0_cn";
  }
  // Venice AI 路線
  if (engine === "happywan") {
    return mode === "I2V" || mode === "I2V_DUAL_FRAME"
      ? "venice.happywan_i2v"
      : "venice.happywan_r2v";
  }
  if (engine === "seedance_2_5_flash") {
    if (mode === "I2V" || mode === "I2V_DUAL_FRAME") return "venice.seedance_2_5_i2v";
    if (mode === "EDIT") return "venice.seedance_2_5_edit";
    return "venice.seedance_2_5_r2v_flash";
  }
  if (engine === "seedance_2_5_std") {
    if (mode === "I2V" || mode === "I2V_DUAL_FRAME") return "venice.seedance_2_5_i2v";
    return "venice.seedance_2_5_r2v_std";
  }
  return mode === "I2V" || mode === "I2V_DUAL_FRAME"
    ? "venice.wan_3_0_i2v"
    : "venice.wan_3_0_r2v";
}

function buildAssetLookup(manifest: Manifest): Map<string, AssetRecord> {
  const map = new Map<string, AssetRecord>();
  for (const a of manifest.assets) {
    const code = (
      a.assetCode ||
      a.label.match(/^([A-Z]\d+)/i)?.[1] ||
      ""
    ).toUpperCase();
    if (code && !map.has(code)) {
      map.set(code, a);
    }
  }
  return map;
}

function normalizeAssetRole(
  code: string,
  found?: AssetRecord
): ShotMatchedAsset["role"] {
  if (found) {
    if (
      found.assetRole === "character" ||
      found.assetRole === "scene" ||
      found.assetRole === "prop" ||
      found.assetRole === "audio" ||
      found.assetRole === "reference_video"
    ) {
      return found.assetRole;
    }
  }
  const upper = code.toUpperCase();
  if (upper.startsWith("C") || upper.startsWith("E")) return "character";
  if (upper.startsWith("S")) return "scene";
  if (upper.startsWith("P")) return "prop";
  if (upper.startsWith("A")) return "audio";
  return "other";
}

function sanitizeString(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val.trim() : fallback;
}

function sanitizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean);
}

function normalizeEngine(val: unknown, fallback: IdeaVideoEngine): IdeaVideoEngine {
  const s = String(val || "").toLowerCase();
  if (s.includes("seedance") && s.includes("std")) return "seedance_2_5_std";
  if (s.includes("seedance")) return "seedance_2_5_flash";
  if (s.includes("wan_3") || s.includes("wan3")) return "wan_3_0";
  if (s.includes("happywan")) return "happywan";
  return fallback;
}

function normalizePlatform(val: unknown, fallback: IdeaPlatform): IdeaPlatform {
  const s = String(val || "").toLowerCase();
  if (s === "venice") return "venice";
  if (s === "renoise") return "renoise";
  return fallback;
}

function normalizeGenMode(val: unknown): IdeaGenerationMode {
  const s = String(val || "R2V").toUpperCase();
  if (s === "I2V" || s === "I2V_DUAL_FRAME" || s === "EDIT" || s === "EXTEND") {
    return s;
  }
  return "R2V";
}

function normalizeDialogue(raw: unknown): ShotDialogueLine[] {
  if (!Array.isArray(raw)) return [];
  const out: ShotDialogueLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const line = sanitizeString(obj.line);
    if (!line) continue;
    const pureChars = line.replace(/[\s，。！？、；：「」『』（）()…"'\-—]/g, "").length;
    const estimatedSec = Number((pureChars / 3.5).toFixed(1));
    out.push({
      speakerCode: sanitizeString(obj.speakerCode, "C01").toUpperCase(),
      voiceAssetCode: sanitizeString(obj.voiceAssetCode).toUpperCase() || undefined,
      delivery: sanitizeString(obj.delivery),
      line,
      charCount: pureChars,
      estimatedSec,
      mouthSync: obj.mouthSync === "VO閉嘴" ? "VO閉嘴" : "口型同步",
    });
  }
  return out;
}

function evaluateShotRisks(
  shot: StoryboardShot,
  clip: StoryboardClip | undefined
): ShotRiskFlag[] {
  const flags: ShotRiskFlag[] = [];

  const missing = shot.matchedAssets.filter((a) => a.bindStatus === "missing_asset");
  if (missing.length > 0) {
    flags.push({
      code: "MISSING_ASSET",
      severity: "error",
      message: `缺少專案綁定素材：${missing.map((m) => m.assetCode).join(", ")}`,
      suggestedFix: "請於資產庫上傳或匯入對應 @material:<ID>",
    });
  }

  const refImages = shot.matchedAssets.filter(
    (a) => a.role === "character" || a.role === "scene" || a.role === "prop"
  );
  if (refImages.length > 3) {
    flags.push({
      code: "REF_IMAGE_OVERFLOW",
      severity: "warn",
      message: `單鏡引用 ${refImages.length} 張參考圖（建議 ≤3 張以防臉漂移）`,
      suggestedFix: "可先以 Seedream 5.5 Edit 進行多圖合圖定妝或拆鏡",
    });
  }

  const totalDlgChars = shot.dialogue.reduce((acc, d) => acc + d.charCount, 0);
  if (totalDlgChars > 0 && totalDlgChars / Math.max(shot.durationSec, 0.5) > 4.2) {
    flags.push({
      code: "DIALOGUE_OVERSPEED",
      severity: "warn",
      message: `對白偏長（${totalDlgChars} 字 / ${shot.durationSec}s，建議 ≤4 字/秒）`,
      suggestedFix: "精簡口語台詞或延長該鏡秒數",
    });
  }

  const combinedText = `${shot.openingFrame} ${shot.mainAction} ${shot.endState} ${shot.soundHint}`;
  if (/宛如|犹如|仿佛|如同|呼啸|呼嘯/.test(combinedText)) {
    flags.push({
      code: "LITERARY_REGRESSION",
      severity: "warn",
      message: "偵測到小說修辭或高風險音景詞（如 宛如/仿佛/呼嘯）",
      suggestedFix: "改為純物理白話描寫，暗夜改用「平緩冷風輕拂細碎沙沙聲」",
    });
  }

  if (
    /85mm/i.test(`${shot.cameraMoveSummary} ${shot.cameraSpecs?.lensFocal || ""}`) &&
    /正臉|正脸|特寫|特写/.test(`${shot.shotSize} ${shot.openingFrame}`)
  ) {
    flags.push({
      code: "FACE_85MM_RISK",
      severity: "warn",
      message: "85mm 正臉特寫易觸發臉部崩壞或審核退件",
      suggestedFix: "建議改為 60° 側臉、下頷特寫或 50mm 中近景",
    });
  }

  if (/血|屍|尸|斷肢|斬首|開膛/.test(combinedText) && clip?.recommendedEngine !== "wan_3_0") {
    flags.push({
      code: "SOFT_MODERATION_RISK",
      severity: "warn",
      message: "含敏感寫實衝突詞，HappyWan/Seedance 可能軟審核",
      suggestedFix: "改為暗紅液體視覺代換，或將本 Clip 切換至 Wan 3.0",
    });
  }

  if (clip) {
    const maxSec = clip.recommendedEngine === "happywan" ? 45 : 30;
    if (clip.targetDurationSec > maxSec) {
      flags.push({
        code: "CLIP_DURATION_OVERFLOW",
        severity: "error",
        message: `所屬 ${clip.clipId} 總秒數 ${clip.targetDurationSec}s 超過 ${clip.recommendedEngine} 上限 (${maxSec}s)`,
        suggestedFix: "縮短鏡次秒數或拆分為多條 Clip",
      });
    }
  }

  return flags;
}

/**
 * 確定性水合：重算 CL01/SH01 編號、無空隙時間軸、Clip 總秒數、presetId、@material 資產綁定與風險標記
 */
export function rehydrateStoryboard(
  payload: StoryboardPayload,
  manifest: Manifest
): StoryboardPayload {
  const assetMap = buildAssetLookup(manifest);
  const aspect = payload.styleBible.aspectRatio || "21:9";

  // 確保至少有一條 Clip
  const clips: StoryboardClip[] =
    payload.clips.length > 0
      ? payload.clips.map((c, idx) =>
          StoryboardClipSchema.parse({
            ...c,
            clipId: c.clipId || `CL${String(idx + 1).padStart(2, "0")}`,
          })
        )
      : [
          StoryboardClipSchema.parse({
            clipId: "CL01",
            title: "主段落 01",
            recommendedEngine: "happywan",
            recommendedPlatform: "renoise",
            recommendedPresetId: "renoise.happywan_cn",
            generationMode: "R2V",
          }),
        ];

  const clipMap = new Map<string, StoryboardClip>();
  for (const c of clips) {
    c.shotIds = [];
    clipMap.set(c.clipId, c);
  }

  const firstClipId = clips[0].clipId;
  const cursorByClip = new Map<string, number>();

  const hydratedShots: StoryboardShot[] = payload.shots.map((shot, globalIdx) => {
    const validClipId = clipMap.has(shot.clipId) ? shot.clipId : firstClipId;
    const clip = clipMap.get(validClipId)!;
    const curStart = cursorByClip.get(validClipId) ?? 0;
    const dur = Math.max(0.5, Number(shot.durationSec) || 3);
    const roundedDur =
      clip.recommendedEngine === "happywan"
        ? Math.round(dur * 2) / 2
        : Math.max(1, Math.round(dur));
    const startSec = Number(curStart.toFixed(1));
    const endSec = Number((curStart + roundedDur).toFixed(1));
    cursorByClip.set(validClipId, endSec);

    // 合併 shot.assetCodes + dialogue voiceAssetCode
    const codeSet = new Set<string>(
      shot.assetCodes.map((c) => c.trim().toUpperCase()).filter(Boolean)
    );
    for (const dlg of shot.dialogue) {
      if (dlg.speakerCode) codeSet.add(dlg.speakerCode.toUpperCase());
      if (dlg.voiceAssetCode) codeSet.add(dlg.voiceAssetCode.toUpperCase());
    }
    const finalCodes = Array.from(codeSet);

    const matchedAssets: ShotMatchedAsset[] = finalCodes.map((code) => {
      const found = assetMap.get(code);
      if (found) {
        const hasMat = Boolean(found.externalRefs?.renoiseMaterialId);
        return {
          assetCode: code,
          role: normalizeAssetRole(code, found),
          label: found.label,
          renoiseMaterialId: found.externalRefs?.renoiseMaterialId,
          localAssetId: found.assetId,
          filePath: found.absolutePath,
          httpUrl: found.httpUrl || undefined,
          bindStatus: hasMat ? "bound_material" : "bound_local_only",
        };
      }
      return {
        assetCode: code,
        role: normalizeAssetRole(code),
        label: `${code}（未註冊）`,
        bindStatus: "missing_asset",
      };
    });

    clip.shotIds.push(shot.shotId);

    const parsedCam = CameraMotionTypeSchema.safeParse(shot.cameraStyleId);
    const resolvedCamId = parsedCam.success
      ? parsedCam.data
      : inferCameraStyleId(
          `${shot.cameraMoveSummary || ""} ${shot.shotSize || ""} ${(shot.controlTags || []).join(" ")}`
        ).cameraStyleId;

    const normalizedShot: StoryboardShot = StoryboardShotSchema.parse({
      ...shot,
      cameraStyleId: resolvedCamId,
      shotNumber: `SH${String(globalIdx + 1).padStart(2, "0")}`,
      clipId: validClipId,
      aspectRatio: aspect,
      startSec,
      endSec,
      durationSec: roundedDur,
      assetCodes: finalCodes,
      matchedAssets,
      riskFlags: [],
    });

    return normalizedShot;
  });

  // 回寫每條 Clip 總秒數與標準 PresetId
  for (const c of clips) {
    const total = cursorByClip.get(c.clipId) ?? 0;
    c.targetDurationSec = Math.max(2, Math.round(total || c.targetDurationSec || 10));
    c.recommendedPresetId = mapEngineToPresetId(
      c.recommendedEngine,
      c.recommendedPlatform,
      c.generationMode
    );
  }

  // 最後評估每鏡風險標記（需讀取最終 clip.targetDurationSec）
  for (const s of hydratedShots) {
    s.riskFlags = evaluateShotRisks(s, clipMap.get(s.clipId));
  }

  return StoryboardPayloadSchema.parse({
    ...payload,
    clips,
    shots: hydratedShots,
  });
}

/**
 * 將 LLM 精簡扁平 JSON 水合為完整 StoryboardPayload（寬鬆容錯防截斷爆 Zod）
 */
export function hydrateStoryboardFromLlmRaw(
  rawObj: unknown,
  context: {
    inputSource: StoryboardPayload["inputSource"];
    inputFilePath?: string;
    inputScriptText: string;
    defaultPlatform: IdeaPlatform;
    defaultEngine: IdeaVideoEngine;
    aspectRatio: ImageAspectRatio;
    filmStock: string;
  },
  manifest: Manifest
): StoryboardPayload {
  if (!rawObj || typeof rawObj !== "object") {
    throw new Error("分鏡 JSON 根物件格式無效");
  }
  const obj = rawObj as Record<string, unknown>;
  const rawBible = (obj.styleBible && typeof obj.styleBible === "object"
    ? obj.styleBible
    : {}) as Record<string, unknown>;
  const rawColor = (rawBible.colorPalette && typeof rawBible.colorPalette === "object"
    ? rawBible.colorPalette
    : {}) as Record<string, unknown>;
  const rawSpatial = (rawBible.spatialAnchors && typeof rawBible.spatialAnchors === "object"
    ? rawBible.spatialAnchors
    : {}) as Record<string, unknown>;

  const parsedAspect = ImageAspectRatioSchema.safeParse(rawBible.aspectRatio);
  const styleBible = IdeaStyleBibleSchema.parse({
    aspectRatio: parsedAspect.success ? parsedAspect.data : context.aspectRatio,
    filmStock: sanitizeString(rawBible.filmStock, context.filmStock),
    lightingDirection: sanitizeString(rawBible.lightingDirection),
    colorPalette: {
      primary65: sanitizeString(rawColor.primary65),
      secondary25: sanitizeString(rawColor.secondary25),
      baseAccent10: sanitizeString(rawColor.baseAccent10),
      burstAccents: Array.isArray(rawColor.burstAccents)
        ? rawColor.burstAccents
            .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === "object"))
            .map((b) => ({
              shotId: sanitizeString(b.shotId, "SH01"),
              colorDesc: sanitizeString(b.colorDesc),
            }))
        : [],
    },
    spatialAnchors: {
      left: sanitizeString(rawSpatial.left),
      center: sanitizeString(rawSpatial.center),
      right: sanitizeString(rawSpatial.right),
      axisRule: sanitizeString(rawSpatial.axisRule),
    },
    blockingSummary: sanitizeString(rawBible.blockingSummary) || undefined,
    stateMonotonicAxis: sanitizeString(rawBible.stateMonotonicAxis),
    audioBaseline: sanitizeString(
      rawBible.audioBaseline,
      "無配樂；暗夜尾鏡守平緩冷風輕拂細碎沙沙聲"
    ),
  });

  const rawClips = Array.isArray(obj.clips) ? obj.clips : [];
  const clipIdAlias = new Map<string, string>();
  const clips: StoryboardClip[] = rawClips.map((item, idx) => {
    const c = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const normalizedId = `CL${String(idx + 1).padStart(2, "0")}`;
    const rawId = sanitizeString(c.clipId);
    if (rawId) clipIdAlias.set(rawId, normalizedId);
    clipIdAlias.set(normalizedId, normalizedId);

    const engine = normalizeEngine(c.recommendedEngine, context.defaultEngine);
    const platform = normalizePlatform(c.recommendedPlatform, context.defaultPlatform);
    const mode = normalizeGenMode(c.generationMode);

    return StoryboardClipSchema.parse({
      clipId: normalizedId,
      title: sanitizeString(c.title, `段落 ${idx + 1}`),
      targetDurationSec: Number(c.targetDurationSec) || 12,
      recommendedEngine: engine,
      recommendedPlatform: platform,
      recommendedPresetId: mapEngineToPresetId(engine, platform, mode),
      generationMode: mode,
      routeRationale: sanitizeString(c.routeRationale),
      cutStyle: sanitizeString(c.cutStyle, "硬切"),
      genrePacing: sanitizeString(c.genrePacing, "暗黑寫實懸疑，節奏遞進"),
      crossClipCut: sanitizeString(c.crossClipCut) || undefined,
      audioBridge: sanitizeString(c.audioBridge) || undefined,
      shotIds: [],
    });
  });

  const rawShots = Array.isArray(obj.shots) ? obj.shots : [];
  if (rawShots.length === 0) {
    throw new Error("模型回覆的 shots 陣列為空，請重試");
  }

  const shots: StoryboardShot[] = rawShots.map((item, idx) => {
    const s = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const rawClipId = sanitizeString(s.clipId);
    const mappedClipId = clipIdAlias.get(rawClipId) || clips[0]?.clipId || "CL01";
    const shotId = `sh_${randomUUID().slice(0, 6)}`;
    const cameraMoveSummary = sanitizeString(s.cameraMoveSummary || s.cameraMove, "固定微推");
    const shotSize = sanitizeString(s.shotSize, "中景");
    const controlTags = sanitizeStringArray(s.controlTags);
    const rawCam = CameraMotionTypeSchema.safeParse(s.cameraStyleId);
    const cameraStyleId = rawCam.success
      ? rawCam.data
      : inferCameraStyleId(`${cameraMoveSummary} ${shotSize} ${controlTags.join(" ")}`).cameraStyleId;

    return StoryboardShotSchema.parse({
      shotId,
      shotNumber: `SH${String(idx + 1).padStart(2, "0")}`,
      clipId: mappedClipId,
      approvalStatus: "draft",
      durationSec: Math.max(0.5, Number(s.durationSec) || 3),
      shotSize,
      cameraStyleId,
      cameraMoveSummary,
      openingFrame: sanitizeString(s.openingFrame),
      mainAction: sanitizeString(s.mainAction),
      endState: sanitizeString(s.endState),
      assetCodes: sanitizeStringArray(s.assetCodes).map((x) => x.toUpperCase()),
      aspectRatio: styleBible.aspectRatio,
      actingMicroCues: sanitizeString(s.actingMicroCues) || undefined,
      lightingBurst: sanitizeString(s.lightingBurst) || undefined,
      dialogue: normalizeDialogue(s.dialogue),
      silentSpeakers: sanitizeStringArray(s.silentSpeakers).map((x) => x.toUpperCase()),
      soundHint: sanitizeString(s.soundHint),
      controlTags,
      transitionNote: sanitizeString(s.transitionNote, "硬切"),
      continuityNote: sanitizeString(s.continuityNote) || undefined,
      manualEdited: false,
      shotVersion: 1,
    });
  });

  return rehydrateStoryboard(
    {
      inputSource: context.inputSource,
      inputFilePath: context.inputFilePath,
      inputScriptText: context.inputScriptText,
      styleBible,
      clips,
      shots,
    },
    manifest
  );
}

/**
 * 驗證並機械硬隔離點評 Patch 提案（嚴禁 update/delete 碰觸 approved_locked 鏡次）
 */
export function buildSafeRevisionProposal(
  rawObj: unknown,
  context: {
    ideaId: string;
    runId: string;
    engine: AgentEngineId;
    modelUsed: string;
    baseVersion: number;
    storyboard: StoryboardPayload;
    globalComment?: string;
    shotComments: Record<string, string>;
    targetShotIds: string[];
    allowAdjacent: boolean;
    loadedSkills: LoadedSkillMeta[];
    contextWarnings: string[];
  }
): RevisionProposal {
  if (!rawObj || typeof rawObj !== "object") {
    throw new Error("修訂提案 JSON 格式無效");
  }
  const obj = rawObj as Record<string, unknown>;
  const shotById = new Map<string, StoryboardShot>();
  const shotByNumber = new Map<string, StoryboardShot>();
  for (const s of context.storyboard.shots) {
    shotById.set(s.shotId, s);
    shotByNumber.set(s.shotNumber.toUpperCase(), s);
  }

  const resolveShot = (idOrNum: string): StoryboardShot | undefined =>
    shotById.get(idOrNum) || shotByNumber.get(idOrNum.toUpperCase());

  const targetSet = new Set(context.targetShotIds);
  const baseShotVersions: Record<string, number> = {};
  for (const s of context.storyboard.shots) {
    baseShotVersions[s.shotId] = s.shotVersion;
  }

  const violations: string[] = [];
  const continuityConflictAlerts: ContinuityConflictAlert[] = [];

  if (Array.isArray(obj.continuityConflictAlerts)) {
    for (const item of obj.continuityConflictAlerts) {
      if (!item || typeof item !== "object") continue;
      const a = item as Record<string, unknown>;
      const resolved = resolveShot(sanitizeString(a.shotId || a.shotNumber));
      continuityConflictAlerts.push({
        shotId: resolved?.shotId || sanitizeString(a.shotId, "unknown"),
        shotNumber: resolved?.shotNumber || sanitizeString(a.shotNumber, "SH?"),
        attemptedOp: sanitizeString(a.attemptedOp, "update"),
        message: sanitizeString(a.message, "需連動已鎖定鏡次"),
      });
    }
  }

  const sanitizeOps = (
    rawList: unknown,
    bucket: "target" | "adjacent"
  ): RevisionPatchOp[] => {
    if (!Array.isArray(rawList)) return [];
    const safeOps: RevisionPatchOp[] = [];
    for (const rawOp of rawList) {
      if (!rawOp || typeof rawOp !== "object") continue;
      const opObj = rawOp as Record<string, unknown>;
      const opType = sanitizeString(opObj.op);

      if (opType === "update" || opType === "delete") {
        const targetShot = resolveShot(sanitizeString(opObj.shotId));
        if (!targetShot) {
          violations.push(`忽略無效鏡號 ${sanitizeString(opObj.shotId)} 的 ${opType} 操作`);
          continue;
        }
        // 硬保護：絕不允許改動或刪除已鎖定鏡次
        if (targetShot.approvalStatus === "approved_locked") {
          continuityConflictAlerts.push({
            shotId: targetShot.shotId,
            shotNumber: targetShot.shotNumber,
            attemptedOp: opType,
            message: `後端已硬攔截 AI 對已鎖定鏡 ${targetShot.shotNumber} 的 ${opType} 企圖（原因：${sanitizeString(opObj.reason, "無說明")}）。若確定要修改，請先解鎖該鏡。`,
          });
          violations.push(`已硬攔截對鎖定鏡 ${targetShot.shotNumber} 的 ${opType}`);
          continue;
        }
        if (bucket === "target" && !targetSet.has(targetShot.shotId)) {
          // 誤放入 target 的未授權鏡自動降級為黃色相鄰提案或警告
          violations.push(`AI 嘗試修改未點評鏡 ${targetShot.shotNumber}，已隔離至待勾選區`);
        }

        if (opType === "update") {
          const patch =
            opObj.patch && typeof opObj.patch === "object"
              ? { ...(opObj.patch as Record<string, unknown>) }
              : {};
          // 禁止透過 patch 偷改 shotId / approvalStatus / shotVersion
          delete patch.shotId;
          delete patch.approvalStatus;
          delete patch.shotVersion;
          safeOps.push(
            RevisionPatchOpSchema.parse({
              op: "update",
              shotId: targetShot.shotId,
              patch,
              reason: sanitizeString(opObj.reason),
            })
          );
        } else {
          safeOps.push(
            RevisionPatchOpSchema.parse({
              op: "delete",
              shotId: targetShot.shotId,
              reason: sanitizeString(opObj.reason),
            })
          );
        }
      } else if (opType === "insert_after") {
        const afterRaw = opObj.afterShotId;
        const afterResolved =
          typeof afterRaw === "string" && afterRaw.trim()
            ? resolveShot(afterRaw.trim())
            : undefined;
        const clipId =
          sanitizeString(opObj.clipId) ||
          afterResolved?.clipId ||
          context.storyboard.clips[0]?.clipId ||
          "CL01";
        const newShot =
          opObj.newShot && typeof opObj.newShot === "object"
            ? (opObj.newShot as Record<string, unknown>)
            : {};
        safeOps.push(
          RevisionPatchOpSchema.parse({
            op: "insert_after",
            afterShotId: afterResolved ? afterResolved.shotId : null,
            clipId,
            newShot,
            reason: sanitizeString(opObj.reason),
          })
        );
      }
    }
    return safeOps;
  };

  const targetPatches = sanitizeOps(obj.targetPatches, "target");
  const proposedAdjacentPatches = context.allowAdjacent
    ? sanitizeOps(obj.proposedAdjacentPatches, "adjacent")
    : [];

  return RevisionProposalSchema.parse({
    proposalId: `prop_${randomUUID().slice(0, 8)}`,
    ideaId: context.ideaId,
    runId: context.runId,
    engine: context.engine,
    modelUsed: context.modelUsed,
    createdAt: new Date().toISOString(),
    status: "pending",
    baseVersion: context.baseVersion,
    baseShotVersions,
    globalComment: context.globalComment,
    shotComments: context.shotComments,
    targetShotIds: context.targetShotIds,
    allowAdjacent: context.allowAdjacent,
    revisionAudit3Lines: sanitizeStringArray(obj.revisionAudit3Lines).slice(0, 6),
    targetPatches,
    proposedAdjacentPatches,
    continuityConflictAlerts,
    violations,
    loadedSkills: context.loadedSkills,
    contextWarnings: context.contextWarnings,
  });
}

/**
 * 套用修訂提案（含 Shot 級 3-Way 合併衝突偵測 ＋ 鎖定鏡二次防呆）
 */
export function applyRevisionProposalToStoryboard(
  currentStoryboard: StoryboardPayload,
  proposal: RevisionProposal,
  options: {
    acceptedTargetIndices: number[];
    acceptedAdjacentIndices: number[];
    forceOverwriteShotIds?: string[];
  },
  manifest: Manifest
): StoryboardPayload {
  const forceSet = new Set(options.forceOverwriteShotIds ?? []);
  const selectedOps: RevisionPatchOp[] = [];
  for (const i of options.acceptedTargetIndices) {
    if (proposal.targetPatches[i]) selectedOps.push(proposal.targetPatches[i]);
  }
  for (const i of options.acceptedAdjacentIndices) {
    if (proposal.proposedAdjacentPatches[i]) {
      selectedOps.push(proposal.proposedAdjacentPatches[i]);
    }
  }

  if (selectedOps.length === 0) {
    throw new StudioError("VALIDATION_ERROR", "請至少勾選一項修訂提案後再套用", 400);
  }

  const currentMap = new Map(currentStoryboard.shots.map((s) => [s.shotId, s]));
  const conflictingShotIds: string[] = [];

  // Shot 級 3-Way 衝突檢查
  for (const op of selectedOps) {
    if (op.op === "update" || op.op === "delete") {
      const cur = currentMap.get(op.shotId);
      if (!cur) continue;
      if (cur.approvalStatus === "approved_locked") {
        throw new StudioError(
          "VALIDATION_ERROR",
          `鏡次 ${cur.shotNumber} 目前為已鎖定狀態，無法套用 AI 修訂，請先解鎖。`,
          400
        );
      }
      const baseVer = proposal.baseShotVersions[op.shotId];
      if (
        typeof baseVer === "number" &&
        cur.shotVersion !== baseVer &&
        !forceSet.has(op.shotId)
      ) {
        conflictingShotIds.push(op.shotId);
      }
    }
  }

  if (conflictingShotIds.length > 0) {
    throw new StudioError(
      "SHOT_MERGE_CONFLICT",
      `偵測到 ${conflictingShotIds.length} 顆鏡次在等待 AI 期間曾被手動改寫，請於 3-Way 衝突卡中確認要保留手動版或覆蓋為 AI 提案。`,
      409,
      { conflictingShotIds }
    );
  }

  let nextShots = currentStoryboard.shots.map((s) => ({ ...s }));

  // 1. 套用 update
  for (const op of selectedOps) {
    if (op.op !== "update") continue;
    const idx = nextShots.findIndex((s) => s.shotId === op.shotId);
    if (idx < 0) continue;
    const cur = nextShots[idx];
    const p = op.patch;
    const nextMove =
      typeof p.cameraMoveSummary === "string"
        ? p.cameraMoveSummary.trim()
        : typeof p.cameraMove === "string"
        ? p.cameraMove.trim()
        : cur.cameraMoveSummary;
    const explicitCam = CameraMotionTypeSchema.safeParse(p.cameraStyleId);
    const nextCamId = explicitCam.success
      ? explicitCam.data
      : nextMove !== cur.cameraMoveSummary
      ? inferCameraStyleId(nextMove, cur.cameraStyleId).cameraStyleId
      : cur.cameraStyleId;

    nextShots[idx] = StoryboardShotSchema.parse({
      ...cur,
      durationSec:
        typeof p.durationSec === "number" && p.durationSec >= 0.5
          ? p.durationSec
          : cur.durationSec,
      shotSize: typeof p.shotSize === "string" ? p.shotSize.trim() : cur.shotSize,
      cameraStyleId: nextCamId,
      cameraMoveSummary: nextMove,
      openingFrame:
        typeof p.openingFrame === "string" ? p.openingFrame.trim() : cur.openingFrame,
      mainAction:
        typeof p.mainAction === "string" ? p.mainAction.trim() : cur.mainAction,
      endState: typeof p.endState === "string" ? p.endState.trim() : cur.endState,
      assetCodes: Array.isArray(p.assetCodes)
        ? sanitizeStringArray(p.assetCodes).map((x) => x.toUpperCase())
        : cur.assetCodes,
      dialogue: Array.isArray(p.dialogue) ? normalizeDialogue(p.dialogue) : cur.dialogue,
      silentSpeakers: Array.isArray(p.silentSpeakers)
        ? sanitizeStringArray(p.silentSpeakers).map((x) => x.toUpperCase())
        : cur.silentSpeakers,
      soundHint: typeof p.soundHint === "string" ? p.soundHint.trim() : cur.soundHint,
      controlTags: Array.isArray(p.controlTags)
        ? sanitizeStringArray(p.controlTags)
        : cur.controlTags,
      lightingBurst:
        typeof p.lightingBurst === "string" ? p.lightingBurst.trim() : cur.lightingBurst,
      transitionNote:
        typeof p.transitionNote === "string"
          ? p.transitionNote.trim()
          : cur.transitionNote,
      shotVersion: cur.shotVersion + 1,
    });
  }

  // 2. 套用 insert_after
  for (const op of selectedOps) {
    if (op.op !== "insert_after") continue;
    const ns = op.newShot;
    const nsMove = sanitizeString(ns.cameraMoveSummary || ns.cameraMove, "緩推");
    const nsSize = sanitizeString(ns.shotSize, "中景");
    const nsCam = CameraMotionTypeSchema.safeParse(ns.cameraStyleId);
    const inserted = StoryboardShotSchema.parse({
      shotId: `sh_${randomUUID().slice(0, 6)}`,
      shotNumber: "SH99",
      clipId: op.clipId,
      approvalStatus: "draft",
      durationSec: Math.max(0.5, Number(ns.durationSec) || 3),
      shotSize: nsSize,
      cameraStyleId: nsCam.success
        ? nsCam.data
        : inferCameraStyleId(`${nsMove} ${nsSize}`).cameraStyleId,
      cameraMoveSummary: nsMove,
      openingFrame: sanitizeString(ns.openingFrame),
      mainAction: sanitizeString(ns.mainAction),
      endState: sanitizeString(ns.endState),
      assetCodes: sanitizeStringArray(ns.assetCodes).map((x) => x.toUpperCase()),
      aspectRatio: currentStoryboard.styleBible.aspectRatio,
      dialogue: normalizeDialogue(ns.dialogue),
      silentSpeakers: sanitizeStringArray(ns.silentSpeakers).map((x) => x.toUpperCase()),
      soundHint: sanitizeString(ns.soundHint),
      controlTags: sanitizeStringArray(ns.controlTags),
      lightingBurst: sanitizeString(ns.lightingBurst) || undefined,
      transitionNote: sanitizeString(ns.transitionNote, "硬切"),
      manualEdited: false,
      shotVersion: 1,
    });
    if (op.afterShotId) {
      const idx = nextShots.findIndex((s) => s.shotId === op.afterShotId);
      if (idx >= 0) {
        nextShots.splice(idx + 1, 0, inserted);
        continue;
      }
    }
    nextShots.push(inserted);
  }

  // 3. 套用 delete
  const deleteIds = new Set(
    selectedOps.filter((o) => o.op === "delete").map((o) => o.shotId)
  );
  if (deleteIds.size > 0) {
    nextShots = nextShots.filter((s) => !deleteIds.has(s.shotId));
  }

  return rehydrateStoryboard(
    {
      ...currentStoryboard,
      shots: nextShots,
    },
    manifest
  );
}

/**
 * Stage 4 確定性資產展開 ＋ 0-Token Hard/Soft Static Linter
 */
export function expandTemplatePromptForPlatform(
  templatePrompt: string,
  engine: IdeaVideoEngine,
  platform: IdeaPlatform,
  manifest: Manifest
): {
  compiledPrompt: string;
  canvasBindings: PromptCanvasBinding[];
  missingAssetCodes: string[];
} {
  const assetMap = buildAssetLookup(manifest);
  const missingSet = new Set<string>();
  const bindingByCode = new Map<string, PromptCanvasBinding>();
  let imageOrder = 0;
  let audioOrder = 0;
  let videoOrder = 0;

  const isSeedance = engine === "seedance_2_5_flash" || engine === "seedance_2_5_std";

  const compiledPrompt = templatePrompt.replace(
    /\{\{\s*ASSET\s*:\s*([A-Za-z0-9_-]+)\s*\}\}/g,
    (_full, rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      const found = assetMap.get(code);
      const role = normalizeAssetRole(code, found);

      if (!bindingByCode.has(code)) {
        const handle: PromptCanvasBinding["handle"] =
          role === "audio"
            ? "ref_audios"
            : role === "reference_video"
            ? "ref_videos"
            : "ref_images";
        const bindOrder =
          handle === "ref_audios"
            ? ++audioOrder
            : handle === "ref_videos"
            ? ++videoOrder
            : ++imageOrder;

        bindingByCode.set(code, {
          assetCode: code,
          role,
          label: found?.label || `${code}（待補素材）`,
          bindOrder,
          renoiseMaterialId: found?.externalRefs?.renoiseMaterialId,
          localAssetId: found?.assetId,
          filePath: found?.absolutePath,
          httpUrl: found?.httpUrl || undefined,
          handle,
        });
      }

      const binding = bindingByCode.get(code)!;

      if (platform === "renoise") {
        if (binding.renoiseMaterialId) {
          return binding.renoiseMaterialId.startsWith("@")
            ? binding.renoiseMaterialId
            : `@${binding.renoiseMaterialId}`;
        }
        missingSet.add(code);
        return `{{MISSING_MATERIAL:${code}}}`;
      }

      // Venice 路線原生標籤
      if (!found) {
        missingSet.add(code);
      }
      if (binding.handle === "ref_audios") {
        return isSeedance ? `@音訊${binding.bindOrder}` : `音频${binding.bindOrder}`;
      }
      if (binding.handle === "ref_videos") {
        return isSeedance ? `@影片${binding.bindOrder}` : `视频${binding.bindOrder}`;
      }
      return isSeedance ? `@圖片${binding.bindOrder}` : `图${binding.bindOrder}`;
    }
  );

  return {
    compiledPrompt,
    canvasBindings: Array.from(bindingByCode.values()),
    missingAssetCodes: Array.from(missingSet),
  };
}

export function lintCompiledClipPrompt(input: {
  compiledPrompt: string;
  durationSec: number;
  engine: IdeaVideoEngine;
  platform: IdeaPlatform;
  canvasBindings: PromptCanvasBinding[];
  missingAssetCodes: string[];
  burstAccents?: Array<{ shotId: string; colorDesc: string }>;
}): {
  hardBlockers: PromptLintIssue[];
  softWarnings: PromptLintIssue[];
  charCount: number;
} {
  const text = input.compiledPrompt;
  const hardBlockers: PromptLintIssue[] = [];
  const softWarnings: PromptLintIssue[] = [];
  const charCount = text.replace(/\s+/g, "").length;

  // === Hard Blockers ===
  if (/\{\{\s*(?:ASSET|MISSING_MATERIAL)\s*:/.test(text) || /\[(?:佔位符|占位符|角\d+)\]/.test(text)) {
    hardBlockers.push({
      code: "UNRESOLVED_PLACEHOLDER",
      severity: "hard",
      message: "提示詞內殘留未展開之資產槽位或佔位符（如 {{ASSET:...}} / {{MISSING_MATERIAL:...}}）",
      suggestedFix: "請先於資產庫補齊 @material:<ID> 後點擊「0-Token 重綁」，或手動微調。",
    });
  }

  if (input.platform === "renoise" && input.missingAssetCodes.length > 0) {
    hardBlockers.push({
      code: "MISSING_RENOISE_MATERIAL",
      severity: "hard",
      message: `Renoise 路線缺少已驗證之 @material:<ID>：${input.missingAssetCodes.join(", ")}`,
      suggestedFix: "於專案資產庫匯入對應 Renoise 素材 ID 後執行 0-Token 重綁。",
    });
  }

  // 台詞引號內禁止夾帶標籤
  const quoteSegments = text.match(/[「“"]([^」”"]{1,160})[」”"]/g) || [];
  const tagInQuote = quoteSegments.some((seg) =>
    /@material:|@圖片|@图片|图\d|圖\d|\{\{ASSET:/i.test(seg)
  );
  if (tagInQuote) {
    hardBlockers.push({
      code: "TAG_INSIDE_DIALOGUE",
      severity: "hard",
      message: "偵測到台詞引號內夾雜素材標籤（會導致 AI 唸出標籤或吞字）",
      suggestedFix: "將素材標籤移至台詞引號外部的動作敘述區。",
    });
  }

  // 禁寫畫幅/解析度/幀率正文詞
  const forbiddenSpec = text.match(/\b(?:21:9|16:9|9:16|480p|720p|1080p|24fps|30fps|60fps)\b/i);
  if (forbiddenSpec) {
    hardBlockers.push({
      code: "FORBIDDEN_TECH_SPEC_IN_TEXT",
      severity: "hard",
      message: `提示詞正文出現 API 技術參數詞「${forbiddenSpec[0]}」（應交由節點參數欄控制）`,
      suggestedFix: "請刪除正文中的解析度／比例／幀率文字。",
    });
  }

  // 具體人類年齡詞
  const ageHit = text.match(/(?:\d{1,2}\s*[岁歲]|[十廿三四五六七八九]{1,2}[岁歲]|\b\d{1,2}-year-old\b)/i);
  if (ageHit) {
    hardBlockers.push({
      code: "FORBIDDEN_AGE_WORD",
      severity: "hard",
      message: `提示詞含具體年齡詞「${ageHit[0]}」（易觸發平台年齡審查）`,
      suggestedFix: "改以外觀體態與氣質描述（如「年輕男子」「蒼老旅人」）。",
    });
  }

  // 跨模型語法混用檢查
  if (input.platform === "venice" && /@material:\d+/i.test(text)) {
    hardBlockers.push({
      code: "CROSS_PLATFORM_TAG_LEAK",
      severity: "hard",
      message: "Venice 路線提示詞內混入了 Renoise `@material:` 標籤",
      suggestedFix: "執行 0-Token 重綁切換為 Venice 原生標籤。",
    });
  }
  if (input.engine === "happywan" && /(?:\{\s*[^}]+\s*\}|\b00:\d{2}\b)/.test(text)) {
    hardBlockers.push({
      code: "CROSS_ENGINE_SYNTAX_POLLUTION",
      severity: "hard",
      message: "HappyWan 提示詞混入他模型語法（`{}` 或 `00:xx` 時間碼）",
      suggestedFix: "請改用 `0-4秒` 純中文自然時間敘述或重編本段。",
    });
  }

  // 合法秒數上限
  const maxDur = input.engine === "happywan" ? 45 : 30;
  if (input.durationSec < 2 || input.durationSec > maxDur) {
    hardBlockers.push({
      code: "INVALID_DURATION",
      severity: "hard",
      message: `本段秒數 ${input.durationSec}s 超出 ${input.engine} 合法範圍 (2–${maxDur}s)`,
      suggestedFix: "請回到分鏡調整該 Clip 總秒數。",
    });
  }

  // === Soft Warnings（支援導演覆核放行）===
  const firstLine = (text.split(/\r?\n/).find((l) => l.trim().length > 0) || "").trim();
  if (!/(?:\d+\s*秒|一镜到底|一鏡到底)/.test(firstLine)) {
    softWarnings.push({
      code: "OPENING_LINE_FORMAT",
      severity: "soft",
      message: "第一行未見「X秒N鏡…」或「一鏡到底」開頭節奏格式",
      suggestedFix: "確認首行僅含總秒數＋總鏡數＋切鏡方式＋題材節奏且不劇透。",
    });
  }

  if (input.burstAccents && input.burstAccents.length > 0) {
    const headBlock = text.slice(0, 260);
    for (const b of input.burstAccents) {
      const keyword = b.colorDesc.trim().slice(0, 4);
      if (keyword.length >= 2 && headBlock.includes(keyword)) {
        softWarnings.push({
          code: "POSSIBLE_BURST_LEAK",
          severity: "soft",
          message: `開頭前段疑似出現後段爆發光色詞「${keyword}」，請確認是否符合第 0 秒時態隔離`,
        });
        break;
      }
    }
  }

  if (/宛如|犹如|仿佛|如同|呼啸|呼嘯/.test(text)) {
    softWarnings.push({
      code: "LITERARY_OR_HOWL_WORD",
      severity: "soft",
      message: "含疑似文學比喻詞或「呼嘯」，實戰可能造成畫面偏移或暗夜鬼嘯音",
    });
  }

  const maxChars = input.durationSec <= 15 ? 950 : 1650;
  if (charCount > maxChars) {
    softWarnings.push({
      code: "PROMPT_LENGTH_HIGH",
      severity: "soft",
      message: `純字數 ${charCount} 字偏高（本時長建議 ≤${maxChars} 字含緩衝）`,
    });
  }

  const refImgCount = input.canvasBindings.filter((b) => b.handle === "ref_images").length;
  if (refImgCount > 3) {
    softWarnings.push({
      code: "REF_IMAGES_OVER_3",
      severity: "soft",
      message: `本段引用 ${refImgCount} 張參考圖（建議 ≤3 張以保臉部穩定）`,
    });
  }

  return { hardBlockers, softWarnings, charCount };
}

export function buildCompiledClipPrompt(input: {
  clip: StoryboardClip;
  clipShots: StoryboardShot[];
  targetPlatform: IdeaPlatform;
  templatePrompt: string;
  agentSelfCheckSummary?: string;
  loadedSkills: LoadedSkillMeta[];
  contextWarnings: string[];
  compiledByEngine: AgentEngineId;
  compiledByModel: string;
  aspectRatio: ImageAspectRatio;
  burstAccents?: Array<{ shotId: string; colorDesc: string }>;
  manifest: Manifest;
  shotCameraBindings?: ShotCameraBinding[];
}): CompiledClipPrompt {
  const expanded = expandTemplatePromptForPlatform(
    input.templatePrompt,
    input.clip.recommendedEngine,
    input.targetPlatform,
    input.manifest
  );
  const lint = lintCompiledClipPrompt({
    compiledPrompt: expanded.compiledPrompt,
    durationSec: input.clip.targetDurationSec,
    engine: input.clip.recommendedEngine,
    platform: input.targetPlatform,
    canvasBindings: expanded.canvasBindings,
    missingAssetCodes: expanded.missingAssetCodes,
    burstAccents: input.burstAccents,
  });

  const sha = createHash("sha256")
    .update(expanded.compiledPrompt, "utf8")
    .digest("hex");

  return CompiledClipPromptSchema.parse({
    clipId: input.clip.clipId,
    title: input.clip.title,
    shotNumbers: input.clipShots.map((s) => s.shotNumber),
    durationSec: input.clip.targetDurationSec,
    engine: input.clip.recommendedEngine,
    platform: input.targetPlatform,
    presetId: mapEngineToPresetId(
      input.clip.recommendedEngine,
      input.targetPlatform,
      input.clip.generationMode
    ),
    generationMode: input.clip.generationMode,
    aspectRatio: input.aspectRatio,
    templatePrompt: input.templatePrompt,
    compiledPrompt: expanded.compiledPrompt,
    verbatimLocked: true,
    manuallyEdited: false,
    templatePromptOutOfSync: false,
    contentSha256: sha,
    charCount: lint.charCount,
    canvasBindings: expanded.canvasBindings,
    shotCameraBindings: input.shotCameraBindings ?? [],
    missingAssetCodes: expanded.missingAssetCodes,
    hardBlockers: lint.hardBlockers,
    softWarnings: lint.softWarnings,
    overriddenWarnings: [],
    agentSelfCheckSummary: input.agentSelfCheckSummary,
    loadedSkills: input.loadedSkills,
    contextWarnings: input.contextWarnings,
    compiledByEngine: input.compiledByEngine,
    compiledByModel: input.compiledByModel,
    compiledAt: new Date().toISOString(),
  });
}

/**
 * 0-Token 同引擎重綁（嚴禁跨引擎；嚴禁覆蓋使用者手動微調版）
 */
export function rebindCompiledClipSameEngine(
  clip: CompiledClipPrompt,
  targetPlatform: IdeaPlatform,
  targetEngine: IdeaVideoEngine | undefined,
  manifest: Manifest,
  burstAccents?: Array<{ shotId: string; colorDesc: string }>
): CompiledClipPrompt {
  if (targetEngine && targetEngine !== clip.engine) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `0-Token 重綁僅限同引擎補料或 Renoise↔Venice 換標籤；從 ${clip.engine} 改走 ${targetEngine} 須重新編譯本段（防跨模型語法污染）。`,
      400
    );
  }
  if (clip.manuallyEdited || clip.templatePromptOutOfSync) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `${clip.clipId} 已經過手動微調，為避免覆蓋您的手改原味提示詞，已鎖定 0-Token 重綁；請直接微調或點選重編本段。`,
      400
    );
  }

  const expanded = expandTemplatePromptForPlatform(
    clip.templatePrompt,
    clip.engine,
    targetPlatform,
    manifest
  );
  const lint = lintCompiledClipPrompt({
    compiledPrompt: expanded.compiledPrompt,
    durationSec: clip.durationSec,
    engine: clip.engine,
    platform: targetPlatform,
    canvasBindings: expanded.canvasBindings,
    missingAssetCodes: expanded.missingAssetCodes,
    burstAccents,
  });

  const sha = createHash("sha256")
    .update(expanded.compiledPrompt, "utf8")
    .digest("hex");

  return CompiledClipPromptSchema.parse({
    ...clip,
    platform: targetPlatform,
    presetId: mapEngineToPresetId(clip.engine, targetPlatform, clip.generationMode),
    compiledPrompt: expanded.compiledPrompt,
    verbatimLocked: true,
    contentSha256: sha,
    charCount: lint.charCount,
    canvasBindings: expanded.canvasBindings,
    shotCameraBindings: clip.shotCameraBindings ?? [],
    missingAssetCodes: expanded.missingAssetCodes,
    hardBlockers: lint.hardBlockers,
    softWarnings: lint.softWarnings,
    compiledAt: new Date().toISOString(),
  });
}
