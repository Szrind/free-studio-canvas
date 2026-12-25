import crypto, { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  AssembleEpisodeRequest,
  AssembleEpisodeRequestSchema,
  AssetRecord,
  CanvasNode,
  CanvasState,
  CompositeQuoteRequest,
  CompositeQuoteRequestSchema,
  CompositeQuoteResponse,
  CompositeResultRecord,
  CompositeResultRecordSchema,
  CompositeRunRequest,
  CompositeRunRequestSchema,
  EpisodeAssemblyRecord,
  EpisodeAssemblyRecordSchema,
  FilmLookMediumType,
  IdeaStyleBible,
  ImageAspectRatio,
  KeyframeGenerateRequest,
  KeyframeGenerateRequestSchema,
  KeyframeQuoteItem,
  KeyframeQuoteRequest,
  KeyframeQuoteRequestSchema,
  KeyframeQuoteResponse,
  Manifest,
  RenoiseSubjectItem,
  RenoiseSubjectItemSchema,
  RenoiseSubjectKind,
  ResolvedProjectStyleContext,
  ShotKeyframeTake,
  ShotKeyframeTakeSchema,
  StoryboardPayload,
  StoryboardPayloadSchema,
  StoryboardShot,
  StudioError,
} from "@studio/shared";
import { runMediaTool } from "./execTool.js";
import type { StudioEventBus } from "./eventBus.js";
import { IdeaStore, sanitizeCrossPlatformFileName } from "./ideaStore.js";
import { ProjectStore, readJsonFile, toPosixPath, writeJsonAtomic } from "./store.js";
import type { RenoiseMcpClient } from "../providers/renoiseMcpClient.js";

const USD_PER_CREDIT = 0.005;
const MATERIAL_REF_RE = /^(?:material:)?([1-9]\d*)$/;
const SAFE_ASSEMBLY_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;

/**
 * 8 種原生畫幅像素對應表（全部保證雙偶數像素，確保 H.264 / PNG / FFmpeg 零異常）
 */
const ASPECT_DIMENSIONS: Record<
  ImageAspectRatio,
  { mock: [number, number]; "1k": [number, number]; "2k": [number, number] }
> = {
  "21:9": { mock: [840, 360], "1k": [1344, 576], "2k": [2016, 864] },
  "16:9": { mock: [640, 360], "1k": [1280, 720], "2k": [1920, 1080] },
  "9:16": { mock: [360, 640], "1k": [720, 1280], "2k": [1080, 1920] },
  "4:3": { mock: [640, 480], "1k": [1024, 768], "2k": [1600, 1200] },
  "3:4": { mock: [480, 640], "1k": [768, 1024], "2k": [1200, 1600] },
  "3:2": { mock: [600, 400], "1k": [1200, 800], "2k": [1800, 1200] },
  "2:3": { mock: [400, 600], "1k": [800, 1200], "2k": [1200, 1800] },
  "1:1": { mock: [512, 512], "1k": [1024, 1024], "2k": [1536, 1536] },
};

const MOCK_RENOISE_SUBJECTS: RenoiseSubjectItem[] = [
  {
    ref: "subject:mock_char_lin_muxue",
    kind: "character",
    owner: "me",
    name: "林暮雪（Mock 角色）",
    description:
      "青衣暗紋古裝女道士，神情冷峻克制，黑長直髮配銀素簪，左眉尾有一道極淡細疤；常持青銅鎮魂鈴。",
    photos: ["material:990001"],
    voice: "material:990009",
  },
  {
    ref: "subject:mock_prop_bronze_bell",
    kind: "product",
    owner: "me",
    name: "青銅鎮魂鈴（Mock 道具）",
    description:
      "斑駁氧化銅綠與暗金包漿之古法三足銅鈴，鈴身陰刻八卦符紋，繫暗紅褪色麻繩穗子。",
    photos: ["material:990002"],
    voice: null,
  },
];

function ensureEven(n: number, min = 64, max = 3840): number {
  const clamped = Math.max(min, Math.min(max, Math.round(n)));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

function parseStrictMaterialRef(raw: string): { ref: string; numericId: string } {
  const trimmed = String(raw || "").trim();
  const match = trimmed.match(MATERIAL_REF_RE);
  if (!match) {
    throw new StudioError(
      "VALIDATION_ERROR",
      `無效的 Renoise materialRef 格式（僅允許 material:<正整數>）：${trimmed}`,
      400
    );
  }
  return { ref: `material:${match[1]}`, numericId: match[1] };
}

function normalizeOptionalMaterialRef(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const match = String(raw).trim().match(MATERIAL_REF_RE);
  return match ? `material:${match[1]}` : undefined;
}

function guessImageContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return "image/png";
}

async function fileToDataUri(filePath: string): Promise<string> {
  const buf = await fsp.readFile(filePath);
  const mime = guessImageContentType(filePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>\\)]+/g) ?? [];
  return Array.from(new Set(matches));
}

function extractCurlHeaders(curlText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const re = /-H\s+['"]([^:'"]+):\s*([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(curlText)) !== null) {
    headers[m[1].trim()] = m[2].trim();
  }
  return headers;
}

function formatCompactStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function isPathInsideDir(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedParent = path.resolve(parentDir);
  const rel = path.relative(resolvedParent, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export interface ResolvedShotRef {
  label: string;
  assetCode: string;
  role: string;
  renoiseMaterialId?: string;
  localFilePath?: string;
}

interface ProbedVideoMeta {
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

/**
 * 進階製片三件套核心引擎（Phase 5）：
 * - Pillar 1：分鏡視覺首幀牆（8 比例自選、融合實拍／2D 動漫／3D 風格鎖、一鍵鋪畫布）
 * - Pillar 2：多段 Clip 零扣費 FFmpeg 單集串片匯出 MP4（硬切／黑場淡入淡出／平滑疊化）
 * - Pillar 3：雙庫角色＋道具合圖減負（Renoise 雲端角色產品庫 × VPS 本機庫，支援雙向回存）
 */
export class ProductionService {
  constructor(
    private readonly store: ProjectStore,
    private readonly ideaStore: IdeaStore,
    private readonly eventBus: StudioEventBus,
    private readonly renoiseClient: RenoiseMcpClient
  ) {}

  // ==========================================================================
  // 共用底層工具（探測、Mock 測試圖、Renoise / Venice 生圖）
  // ==========================================================================

  private async probeImageDimensions(
    filePath: string,
    fallback: [number, number]
  ): Promise<{ width: number; height: number }> {
    try {
      const { stdout } = await runMediaTool(this.store.config.ffprobePath, [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height",
        "-of",
        "json",
        filePath,
      ]);
      const parsed = JSON.parse(stdout) as {
        streams?: Array<{ width?: number; height?: number }>;
      };
      const st = parsed.streams?.[0];
      if (st?.width && st?.height) {
        return { width: st.width, height: st.height };
      }
    } catch {
      // 探測失敗退回目標尺寸
    }
    return { width: fallback[0], height: fallback[1] };
  }

  private async probeVideoMeta(filePath: string): Promise<ProbedVideoMeta> {
    const { stdout } = await runMediaTool(this.store.config.ffprobePath, [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        duration?: string;
      }>;
    };
    const streams = parsed.streams ?? [];
    const vStream = streams.find((s) => s.codec_type === "video");
    if (!vStream || !vStream.width || !vStream.height) {
      throw new StudioError(
        "MEDIA_TOOL_ERROR",
        `影片檔案缺少有效視訊軌，無法參與串片：${path.basename(filePath)}`,
        422
      );
    }
    const rawDur =
      Number.parseFloat(parsed.format?.duration || "") ||
      Number.parseFloat(vStream.duration || "") ||
      0;
    if (!Number.isFinite(rawDur) || rawDur <= 0.05) {
      throw new StudioError(
        "MEDIA_TOOL_ERROR",
        `影片時長異常（${rawDur}s），無法參與串片：${path.basename(filePath)}`,
        422
      );
    }
    const hasAudio = streams.some((s) => s.codec_type === "audio");
    return {
      width: vStream.width,
      height: vStream.height,
      durationSec: Number(rawDur.toFixed(3)),
      hasAudio,
    };
  }

  /**
   * 產出對應畫幅的黑金 Mock PNG（純 FFmpeg 內建 filter，不依賴字體檔，零外部 API 呼叫）
   */
  private async generateMockStillImage(
    outPath: string,
    aspectRatio: ImageAspectRatio,
    accentHex = "0xE2BE5B"
  ): Promise<{ width: number; height: number }> {
    const [w, h] = ASPECT_DIMENSIONS[aspectRatio].mock;
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    const innerX = Math.max(8, Math.round(w * 0.04));
    const innerY = Math.max(8, Math.round(h * 0.05));
    const innerW = Math.max(16, w - innerX * 2);
    const innerH = Math.max(16, h - innerY * 2);
    const barY = Math.round(h * 0.5) - 1;
    const vf = [
      `drawbox=x=${innerX}:y=${innerY}:w=${innerW}:h=${innerH}:color=${accentHex}@0.85:t=2`,
      `drawbox=x=${innerX + 12}:y=${barY}:w=${Math.max(12, innerW - 24)}:h=2:color=0xFFFFFF@0.22:t=fill`,
    ].join(",");

    await runMediaTool(this.store.config.ffmpegPath, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=0x111114:s=${w}x${h}:d=1`,
      "-vf",
      vf,
      "-frames:v",
      "1",
      outPath,
    ]);
    return { width: w, height: h };
  }

  private extractFirstMaterialRef(
    structured: Record<string, unknown> | null,
    rawText: string
  ): string | undefined {
    if (structured) {
      const lists = [
        structured.materials,
        structured.items,
        structured.results,
        structured.material ? [structured.material] : undefined,
      ];
      for (const candidate of lists) {
        if (!Array.isArray(candidate) || candidate.length === 0) continue;
        const first = candidate[0];
        if (typeof first === "string") {
          const norm = normalizeOptionalMaterialRef(first);
          if (norm) return norm;
        } else if (first && typeof first === "object") {
          const obj = first as Record<string, unknown>;
          const raw = obj.ref ?? obj.materialRef ?? obj.materialId ?? obj.id;
          if (typeof raw === "number" && raw > 0) return `material:${raw}`;
          if (typeof raw === "string") {
            const norm = normalizeOptionalMaterialRef(raw);
            if (norm) return norm;
          }
        }
      }
      const direct =
        structured.ref ?? structured.materialRef ?? structured.materialId ?? structured.id;
      if (typeof direct === "number" && direct > 0) return `material:${direct}`;
      if (typeof direct === "string") {
        const norm = normalizeOptionalMaterialRef(direct);
        if (norm) return norm;
      }
    }
    const m = rawText.match(/material:([1-9]\d*)/i);
    return m ? `material:${m[1]}` : undefined;
  }

  private async uploadLocalFileToRenoise(localFilePath: string): Promise<string> {
    const buf = await fsp.readFile(localFilePath);
    const size = buf.byteLength;
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    const contentType = guessImageContentType(localFilePath);

    const step1 = await this.renoiseClient.callToolDetailed("upload_files", {
      files: [{ path: localFilePath, contentType, size, sha256, scope: "user" }],
    });
    const immediate = this.extractFirstMaterialRef(step1.structured, step1.rawText);
    if (immediate) return immediate;

    let uploadId: string | undefined;
    let putUrl: string | undefined;
    let putHeaders: Record<string, string> = { "Content-Type": contentType };

    const st = step1.structured;
    if (st) {
      const uploads = Array.isArray(st.uploads)
        ? (st.uploads as Array<Record<string, unknown>>)
        : [];
      if (uploads.length > 0) {
        const first = uploads[0];
        if (typeof first.uploadId === "string") uploadId = first.uploadId;
        if (typeof first.url === "string") putUrl = first.url;
        else if (typeof first.putUrl === "string") putUrl = first.putUrl;
        else if (typeof first.uploadUrl === "string") putUrl = first.uploadUrl;
        if (first.headers && typeof first.headers === "object") {
          putHeaders = { ...putHeaders, ...(first.headers as Record<string, string>) };
        }
      }
      if (!uploadId && Array.isArray(st.uploadIds) && typeof st.uploadIds[0] === "string") {
        uploadId = st.uploadIds[0];
      }
      if (!putUrl && typeof st.curl === "string") {
        putUrl = extractUrlsFromText(st.curl)[0];
        putHeaders = { ...putHeaders, ...extractCurlHeaders(st.curl) };
      }
    }
    if (!putUrl && step1.rawText) {
      putUrl = extractUrlsFromText(step1.rawText)[0];
      putHeaders = { ...putHeaders, ...extractCurlHeaders(step1.rawText) };
    }
    if (!uploadId && step1.rawText) {
      const mId = step1.rawText.match(/uploadIds["']?\s*[:=]\s*\[?\s*["']([^"'\]]+)["']/i);
      if (mId) uploadId = mId[1];
    }

    if (!putUrl || !uploadId) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `無法解析 Renoise upload_files 預簽章資訊：${step1.rawText.slice(0, 260)}`,
        502
      );
    }

    const putRes = await fetch(putUrl, {
      method: "PUT",
      headers: putHeaders,
      body: buf,
    });
    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => "");
      throw new StudioError(
        "PROVIDER_ERROR",
        `上傳素材至 Renoise 雲端失敗 (${putRes.status})：${errText.slice(0, 200)}`,
        502
      );
    }

    const step2 = await this.renoiseClient.callToolDetailed("upload_files", {
      uploadIds: [uploadId],
    });
    const finalRef = this.extractFirstMaterialRef(step2.structured, step2.rawText);
    if (!finalRef) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise 註冊素材完成但未回傳 material ID：${step2.rawText.slice(0, 260)}`,
        502
      );
    }
    return finalRef;
  }

  private async executeRenoiseImageLive(input: {
    modelId: string;
    prompt: string;
    aspectRatio: ImageAspectRatio;
    resolution: "1k" | "2k";
    referenceMaterialIds: string[];
    outPath: string;
    label: string;
  }): Promise<{
    outPath: string;
    renoiseTaskId: string;
    creditsCharged?: number;
    estimatedUsd?: number;
  }> {
    const uniqueRefs = Array.from(new Set(input.referenceMaterialIds));
    let finalPrompt = input.prompt.trim();

    // Renoise 硬性規定：references 與 prompt 內 @material:<ID> 須對應一致
    const missingInPrompt = uniqueRefs.filter((ref) => !finalPrompt.includes(`@${ref}`));
    if (missingInPrompt.length > 0) {
      finalPrompt = `參考視覺鎖定：${missingInPrompt.map((r) => `@${r}`).join("、")}。\n${finalPrompt}`;
    }

    const task: Record<string, unknown> = {
      model: input.modelId,
      prompt: finalPrompt,
      ratio: input.aspectRatio,
      resolution: input.resolution.toLowerCase(),
      label: (input.label.trim() || "studio-image").slice(0, 48),
      idempotencyKey: `studio_prod_${Date.now()}_${randomUUID().slice(0, 6)}`,
    };
    if (uniqueRefs.length > 0) {
      task.references = uniqueRefs.map((ref) => ({ ref, role: "reference_image" }));
    }

    const created = await this.renoiseClient.callToolDetailed("create_tasks", {
      tasks: [task],
    });

    let taskId: number | undefined;
    if (created.structured) {
      const tasks = Array.isArray(created.structured.tasks)
        ? (created.structured.tasks as Array<Record<string, unknown>>)
        : [];
      const firstId = tasks[0]?.taskId ?? tasks[0]?.id ?? created.structured.taskId;
      if (typeof firstId === "number" && firstId > 0) taskId = firstId;
    }
    if (!taskId && created.rawText) {
      const m = created.rawText.match(/(?:task:|#)(\d+)/i);
      if (m) taskId = Number.parseInt(m[1], 10);
    }
    if (!taskId) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise create_tasks 未回傳有效 taskId：${created.rawText.slice(0, 260)}`,
        502
      );
    }

    let creditsCharged: number | undefined;
    for (let attempt = 0; attempt < 24; attempt++) {
      const waitRes = await this.renoiseClient.callToolDetailed("wait_tasks", {
        taskIds: [taskId],
        waitSeconds: 25,
      });
      const tasks = Array.isArray(waitRes.structured?.tasks)
        ? (waitRes.structured!.tasks as Array<Record<string, unknown>>)
        : [];
      const t = tasks.find((x) => Number(x.taskId) === taskId) ?? tasks[0];
      const status = String(t?.status || "").toLowerCase();
      const done = Boolean(waitRes.structured?.done) || status === "completed";

      if (typeof t?.creditsCharged === "number") {
        creditsCharged = t.creditsCharged;
      }
      if (status === "failed" || status === "error" || status === "cancelled") {
        const reason =
          (typeof t?.error === "string" && t.error) ||
          (typeof t?.message === "string" && t.message) ||
          waitRes.rawText;
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise 生圖任務 #${taskId} 失敗 (${status})：${reason}`,
          502
        );
      }
      if (done || status === "completed" || /completed/i.test(waitRes.rawText)) {
        break;
      }
      if (attempt === 23) {
        throw new StudioError(
          "PROVIDER_ERROR",
          `Renoise 生圖任務 #${taskId} 等待逾時，請稍後至 Renoise 檢查。`,
          504
        );
      }
    }

    const dl = await this.renoiseClient.callToolDetailed("download_results", {
      taskIds: [taskId],
    });
    const curlStr =
      (dl.structured && typeof dl.structured.curl === "string" ? dl.structured.curl : "") ||
      dl.rawText;
    const downloadUrl = extractUrlsFromText(curlStr)[0];
    if (!downloadUrl) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `Renoise download_results 未回傳圖片下載網址：${dl.rawText.slice(0, 260)}`,
        502
      );
    }

    const fileRes = await fetch(downloadUrl);
    if (!fileRes.ok) {
      throw new StudioError("PROVIDER_ERROR", `下載 Renoise 生圖成品失敗 (${fileRes.status})`, 502);
    }
    const arrBuf = await fileRes.arrayBuffer();
    if (arrBuf.byteLength < 256) {
      throw new StudioError("PROVIDER_ERROR", "下載之 Renoise 圖片檔案過小或已損毀", 502);
    }
    await fsp.mkdir(path.dirname(input.outPath), { recursive: true });
    await fsp.writeFile(input.outPath, Buffer.from(arrBuf));

    return {
      outPath: input.outPath,
      renoiseTaskId: `task:${taskId}`,
      creditsCharged,
      estimatedUsd:
        typeof creditsCharged === "number"
          ? Number((creditsCharged * USD_PER_CREDIT).toFixed(4))
          : undefined,
    };
  }

  private async executeVeniceImageLive(input: {
    modelId: string;
    prompt: string;
    aspectRatio: ImageAspectRatio;
    resolution: "1k" | "2k";
    refImagePaths: string[];
    outPath: string;
  }): Promise<{ outPath: string; estimatedUsd: number }> {
    const apiKey = this.store.config.veniceApiKey;
    if (!apiKey) {
      throw new StudioError(
        "PROVIDER_ERROR",
        "尚未設定 VENICE_API_KEY，無法於 LIVE 模式呼叫 Venice 生圖服務。",
        503
      );
    }
    const baseUrl = this.store.config.veniceBaseUrl;
    const useEdit = input.refImagePaths.length > 0 || input.modelId.includes("edit");
    await fsp.mkdir(path.dirname(input.outPath), { recursive: true });

    if (useEdit && input.refImagePaths.length > 0) {
      const editModel = input.modelId.includes("edit") ? input.modelId : "seedream-v5-5-edit";
      const cappedPaths = input.refImagePaths.slice(0, 3);
      const images = await Promise.all(cappedPaths.map((p) => fileToDataUri(p)));
      const payload: Record<string, unknown> = {
        modelId: editModel,
        prompt: input.prompt,
        images,
        enhance_prompt: false,
        output_format: "png",
        aspect_ratio: input.aspectRatio,
      };
      const payloadBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
      if (payloadBytes > 31 * 1024 * 1024) {
        throw new StudioError(
          "PAYLOAD_TOO_LARGE",
          `多圖合圖請求達 ${(payloadBytes / 1024 / 1024).toFixed(1)} MiB，接近 Venice 32 MiB 上限，請縮減參考圖大小。`,
          413
        );
      }

      const res = await fetch(`${baseUrl}/image/multi-edit`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new StudioError(
          "PROVIDER_ERROR",
          `Venice /image/multi-edit 呼叫失敗 (${res.status})：${text.slice(0, 260)}`,
          502
        );
      }
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("application/json")) {
        const json = (await res.json()) as { images?: string[] };
        const b64 = json.images?.[0];
        if (!b64) {
          throw new StudioError("PROVIDER_ERROR", "Venice multi-edit 未回傳圖片內容", 502);
        }
        await fsp.writeFile(input.outPath, Buffer.from(b64, "base64"));
      } else {
        await fsp.writeFile(input.outPath, Buffer.from(await res.arrayBuffer()));
      }
      return { outPath: input.outPath, estimatedUsd: 0.05 };
    }

    const genModel = input.modelId.includes("edit") ? "seedream-v5-5" : input.modelId;
    const genBody: Record<string, unknown> = {
      model: genModel,
      prompt: input.prompt,
      aspect_ratio: input.aspectRatio,
      resolution: input.resolution.toUpperCase(),
      format: "png",
      hide_watermark: true,
      safe_mode: false,
      return_binary: false,
    };
    const res = await fetch(`${baseUrl}/image/generate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(genBody),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new StudioError(
        "PROVIDER_ERROR",
        `Venice /image/generate 呼叫失敗 (${res.status})：${text.slice(0, 260)}`,
        502
      );
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("image/")) {
      await fsp.writeFile(input.outPath, Buffer.from(await res.arrayBuffer()));
    } else {
      const json = (await res.json()) as { images?: string[] };
      const b64 = json.images?.[0];
      if (!b64) {
        throw new StudioError("PROVIDER_ERROR", "Venice image/generate 未回傳圖片內容", 502);
      }
      await fsp.writeFile(input.outPath, Buffer.from(b64, "base64"));
    }
    return { outPath: input.outPath, estimatedUsd: 0.04 };
  }

  // ==========================================================================
  // Pillar 1：分鏡視覺首幀牆（Shot Keyframe Wall）
  // ==========================================================================

  private resolveShotImageRefs(
    shot: StoryboardShot,
    manifest: Manifest
  ): ResolvedShotRef[] {
    const out: ResolvedShotRef[] = [];
    const seen = new Set<string>();

    const assetById = new Map(manifest.assets.map((a) => [a.assetId, a]));
    const assetByCode = new Map(
      manifest.assets
        .filter((a) => a.assetCode)
        .map((a) => [a.assetCode!.toUpperCase(), a])
    );

    // 1. 優先讀取分鏡已配對資產（排除 audio 與 reference_video）
    for (const ma of shot.matchedAssets) {
      if (ma.role === "audio" || ma.role === "reference_video") continue;
      if (ma.bindStatus === "missing_asset") continue;
      const codeKey = ma.assetCode.toUpperCase();
      const linked =
        (ma.localAssetId ? assetById.get(ma.localAssetId) : undefined) ??
        assetByCode.get(codeKey);
      if (linked && linked.mediaType !== "image") continue;

      const matId =
        normalizeOptionalMaterialRef(ma.renoiseMaterialId) ??
        normalizeOptionalMaterialRef(linked?.externalRefs?.renoiseMaterialId);
      const localPath = ma.filePath || linked?.absolutePath;
      if (!matId && !localPath) continue;

      const dedupKey = matId || localPath || codeKey;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push({
        label: ma.label || linked?.label || ma.assetCode,
        assetCode: ma.assetCode,
        role: ma.role,
        renoiseMaterialId: matId,
        localFilePath: localPath,
      });
    }

    // 2. 補齊僅列於 shot.assetCodes 但尚未寫進 matchedAssets 的專案資產
    for (const rawCode of shot.assetCodes) {
      const codeKey = rawCode.trim().toUpperCase();
      if (!codeKey || codeKey.startsWith("A")) continue; // 略過音色碼 Axx
      const linked = assetByCode.get(codeKey);
      if (!linked || linked.mediaType !== "image") continue;
      const matId = normalizeOptionalMaterialRef(linked.externalRefs?.renoiseMaterialId);
      const dedupKey = matId || linked.absolutePath || codeKey;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push({
        label: linked.label,
        assetCode: codeKey,
        role: linked.assetRole,
        renoiseMaterialId: matId,
        localFilePath: linked.absolutePath,
      });
    }

    return out;
  }

  /**
   * 編譯單鏡視覺首幀提示詞：
   * - 嚴格依 `activeFilmLook.mediumType` 分流（`live_action` vs `anime_2d` vs `stylized_3d`）
   * - 2D 動漫 / 3D 風格化模式嚴禁注入真人毛孔、實拍皮膚肌理與實拍膠片寫實詞
   */
  public compileShotKeyframePrompt(input: {
    shot: StoryboardShot;
    styleBible: IdeaStyleBible;
    styleCtx: ResolvedProjectStyleContext;
    refs: ResolvedShotRef[];
    provider: "renoise" | "venice";
    includeMatchedRefs: boolean;
    customPrompt?: string;
  }): string {
    const custom = input.customPrompt?.trim();
    if (custom) {
      return custom;
    }

    const { shot, styleBible, styleCtx, refs, provider, includeMatchedRefs } = input;
    const look = styleCtx.activeFilmLook;
    const mediumType: FilmLookMediumType = look?.mediumType ?? "live_action";

    const parts: string[] = [];

    // 1. 媒介畫風基準（動漫 / 3D 絕不寫真人毛孔）
    if (mediumType === "anime_2d") {
      parts.push(
        `【2D 電影級動畫關鍵母幀】${look ? `${look.name}風格，` : ""}純粹 2D 手繪動畫線稿與賽璐珞厚塗光影層次、劇場版美術背景繪製，非實拍真人`
      );
    } else if (mediumType === "stylized_3d") {
      parts.push(
        `【3D 風格化動畫電影母幀】${look ? `${look.name}風格，` : ""}高規格 3D 風格化動畫渲染、美術雕塑造型與電影級體積光影，非實拍真人`
      );
    } else {
      const stock = look?.filmStock || styleBible.filmStock || "Kodak Vision3 500T";
      parts.push(
        `【實拍電影靜態首幀母鏡】${look ? `${look.name}，` : ""}${stock} 電影膠片影調與真實光學景深，物理材質細節清晰、禁止塑膠平滑感與磨皮`
      );
    }

    // 2. 光影與第 0 秒母色卡（嚴守時態隔離，僅鎖定開鏡第 0 秒光影基調）
    const lighting = look?.lightingDirection || styleBible.lightingDirection;
    if (lighting) {
      parts.push(`光影方向：${lighting}`);
    }
    const palette = look?.colorPalette ?? styleBible.colorPalette;
    if (palette.primary65 || palette.secondary25 || palette.baseAccent10) {
      const paletteLine = [palette.primary65, palette.secondary25, palette.baseAccent10]
        .filter(Boolean)
        .join(" / ");
      parts.push(`母色卡（第 0 秒基調）：${paletteLine}`);
    }
    if (look?.directorPromptBlock) {
      parts.push(`視覺質感：${look.directorPromptBlock}`);
    }
    if (look?.textureRules) {
      parts.push(`材質細節：${look.textureRules}`);
    }

    // 3. 參考素材錨定
    if (includeMatchedRefs && refs.length > 0) {
      if (provider === "renoise") {
        const anchors = refs.map((r, idx) =>
          r.renoiseMaterialId
            ? `@${r.renoiseMaterialId}（${r.label}）`
            : `參考圖${idx + 1}（${r.label}）`
        );
        parts.push(`畫面主體與外觀嚴格對齊：${anchors.join("、")}`);
      } else {
        const anchors = refs
          .slice(0, 3)
          .map((r, idx) => `參考圖${idx + 1}（${r.label}）`);
        parts.push(`畫面主體與外觀嚴格對齊：${anchors.join("、")}`);
      }
    }

    // 4. 單鏡構圖、焦段、首幀靜態狀態與微表情
    const camBits = [
      shot.shotSize,
      shot.cameraSpecs?.angle,
      shot.cameraSpecs?.lensFocal,
      shot.cameraMoveSummary ? `運鏡起幅構圖（${shot.cameraMoveSummary}之第 0 秒定格）` : "",
    ].filter(Boolean);
    if (camBits.length > 0) {
      parts.push(`鏡頭構圖：${camBits.join("，")}`);
    }

    const frameDesc = shot.openingFrame?.trim() || shot.mainAction?.trim() || "主角於場景內對峙定格";
    parts.push(`首幀畫面：${frameDesc}`);

    if (shot.actingMicroCues?.trim()) {
      parts.push(`神態微表演：${shot.actingMicroCues.trim()}`);
    }
    if (shot.lightingBurst?.trim()) {
      parts.push(`局部點綴光效：${shot.lightingBurst.trim()}`);
    }

    // 5. 負向與無文字水印硬鎖
    const avoidBits: string[] = [];
    if (look?.avoidRules) avoidBits.push(look.avoidRules);
    if (mediumType === "anime_2d") {
      avoidBits.push("禁止 3D 寫實渲染與真人皮膚寫實肌理");
    } else if (mediumType === "stylized_3d") {
      avoidBits.push("禁止寫實真人照片質感");
    }
    avoidBits.push("單一完整無分割電影定格畫面，嚴禁出現任何文字、字幕、浮水印、圖框或對話氣泡");
    parts.push(`硬性約束：${avoidBits.join("；")}。`);

    return parts.join("\n");
  }

  private resolveKeyframeModelId(
    provider: "renoise" | "venice",
    requestedModelId: string | undefined,
    hasAnyRef: boolean
  ): string {
    if (requestedModelId && requestedModelId.trim()) {
      return requestedModelId.trim();
    }
    if (provider === "renoise") {
      return "seedream-5-5-cn";
    }
    return hasAnyRef ? "seedream-v5-5-edit" : "seedream-v5-5";
  }

  async quoteShotKeyframes(
    projectId: string,
    ideaId: string,
    reqRaw: KeyframeQuoteRequest
  ): Promise<KeyframeQuoteResponse> {
    const req = KeyframeQuoteRequestSchema.parse(reqRaw);
    const [sbVer, styleCtx, manifest] = await Promise.all([
      this.ideaStore.getStageVersion<StoryboardPayload>(projectId, ideaId, "storyboard"),
      this.store.resolveProjectStyleContext(projectId),
      this.store.getManifest(projectId),
    ]);
    if (!sbVer) {
      throw new StudioError("NOT_FOUND", "此演變單尚未產生結構化分鏡表，請先完成 Stage 3 分鏡。", 404);
    }

    const shotMap = new Map(sbVer.data.shots.map((s) => [s.shotId, s]));
    const selectedShots: StoryboardShot[] = [];
    for (const id of req.shotIds) {
      const s = shotMap.get(id);
      if (!s) {
        throw new StudioError("NOT_FOUND", `找不到分鏡鏡次：${id}`, 404);
      }
      selectedShots.push(s);
    }

    const refsByShot = new Map<string, ResolvedShotRef[]>();
    let anyRef = false;
    for (const shot of selectedShots) {
      const refs = req.includeMatchedRefs ? this.resolveShotImageRefs(shot, manifest) : [];
      if (refs.length > 0) anyRef = true;
      refsByShot.set(shot.shotId, refs);
    }

    const modelId = this.resolveKeyframeModelId(req.provider, req.modelId, anyRef);
    const warnings: string[] = [];
    const isMock = this.store.config.providerMode === "mock";

    if (isMock) {
      warnings.push(
        "目前伺服器處於 MOCK 零扣費模式：確認生成將以 FFmpeg 產出對應畫幅測試首幀圖，不會觸發任何外部付費 API。"
      );
    }

    const unitCredits = req.provider === "renoise" ? (req.resolution === "2k" ? 10 : 7) : undefined;
    const unitUsd =
      req.provider === "renoise"
        ? Number(((unitCredits ?? 7) * USD_PER_CREDIT).toFixed(4))
        : modelId.includes("edit")
        ? 0.05
        : 0.04;

    const items: KeyframeQuoteItem[] = [];
    let totalCredits = 0;
    let totalUsd = 0;

    for (const shot of selectedShots) {
      const refs = refsByShot.get(shot.shotId) ?? [];
      if (req.provider === "venice" && refs.length > 3) {
        warnings.push(
          `${shot.shotNumber} 綁定了 ${refs.length} 張參考圖，Venice Multi-Edit 單次上限 3 張，將自動取前 3 張主體參考圖。`
        );
      }
      const compiledPrompt = this.compileShotKeyframePrompt({
        shot,
        styleBible: sbVer.data.styleBible,
        styleCtx,
        refs,
        provider: req.provider,
        includeMatchedRefs: req.includeMatchedRefs,
        customPrompt: req.customPrompts?.[shot.shotId],
      });

      const shotModel =
        req.provider === "venice" && !req.modelId
          ? refs.length > 0
            ? "seedream-v5-5-edit"
            : "seedream-v5-5"
          : modelId;
      const shotUsd =
        req.provider === "venice" ? (shotModel.includes("edit") ? 0.05 : 0.04) : unitUsd;

      if (unitCredits !== undefined) totalCredits += unitCredits;
      totalUsd += shotUsd;

      items.push({
        shotId: shot.shotId,
        shotNumber: shot.shotNumber,
        compiledPrompt,
        refLabels: refs.map((r) => `${r.assetCode}:${r.label}`),
        aspectRatio: req.aspectRatio,
        provider: req.provider,
        modelId: shotModel,
        estimatedCredits: unitCredits,
        estimatedUsd: Number(shotUsd.toFixed(4)),
      });
    }

    // LIVE + Renoise：可選呼叫免費只讀 estimate_cost 取得官方精準積分（不扣費，失敗優雅降級）
    if (!isMock && req.provider === "renoise" && items.length > 0) {
      try {
        const estTasks = items.map((it) => ({
          model: it.modelId,
          prompt: it.compiledPrompt,
          ratio: req.aspectRatio,
          resolution: req.resolution,
        }));
        const est = await this.renoiseClient.callToolDetailed("estimate_cost", {
          tasks: estTasks,
        });
        if (est.structured && typeof est.structured.estimatedCredit === "number") {
          totalCredits = est.structured.estimatedCredit;
          totalUsd = Number((totalCredits * USD_PER_CREDIT).toFixed(4));
          const perItem = Number((totalCredits / items.length).toFixed(2));
          for (const it of items) {
            it.estimatedCredits = perItem;
            it.estimatedUsd = Number((perItem * USD_PER_CREDIT).toFixed(4));
          }
          if (est.structured.sufficient === false) {
            warnings.unshift(
              `⚠️ Renoise 帳戶積分不足！預估需要 ${totalCredits} 積分，目前餘額 ${String(
                est.structured.balance ?? 0
              )} 積分。`
            );
          }
        }
      } catch {
        warnings.push("Renoise 即時免費估價暫時無法連線，已改以本地標準費率估算。");
      }
    }

    return {
      provider: req.provider,
      modelId,
      aspectRatio: req.aspectRatio,
      resolution: req.resolution,
      items,
      totalCredits: req.provider === "renoise" ? Number(totalCredits.toFixed(2)) : undefined,
      totalUsd: Number(totalUsd.toFixed(4)),
      warnings,
    };
  }

  async generateShotKeyframes(
    projectId: string,
    ideaId: string,
    reqRaw: KeyframeGenerateRequest
  ): Promise<{
    generated: Array<{ shotId: string; shotNumber: string; keyframe: ShotKeyframeTake }>;
    ideaRevision: number;
    totalCreditsCharged?: number;
    totalEstimatedUsd?: number;
  }> {
    const req = KeyframeGenerateRequestSchema.parse(reqRaw);
    const [meta, sbVer, styleCtx, manifest] = await Promise.all([
      this.ideaStore.getIdeaMeta(projectId, ideaId),
      this.ideaStore.getStageVersion<StoryboardPayload>(projectId, ideaId, "storyboard"),
      this.store.resolveProjectStyleContext(projectId),
      this.store.getManifest(projectId),
    ]);
    if (!sbVer) {
      throw new StudioError("NOT_FOUND", "此演變單尚未產生結構化分鏡表，請先完成 Stage 3 分鏡。", 404);
    }
    if (
      typeof req.expectedIdeaRevision === "number" &&
      req.expectedIdeaRevision !== meta.revision
    ) {
      throw new StudioError(
        "REVISION_CONFLICT",
        `演變單版本衝突：預期 revision=${req.expectedIdeaRevision}，目前最新為 ${meta.revision}，已中止生圖避免浪費扣費。`,
        409
      );
    }

    const shotMap = new Map(sbVer.data.shots.map((s) => [s.shotId, s]));
    const selectedShots: StoryboardShot[] = [];
    for (const id of req.shotIds) {
      const s = shotMap.get(id);
      if (!s) throw new StudioError("NOT_FOUND", `找不到分鏡鏡次：${id}`, 404);
      selectedShots.push(s);
    }

    const paths = this.store.getProjectPaths(projectId);
    const ideaDir = this.ideaStore.getIdeaDir(projectId, ideaId);
    const keyframesDir = path.join(ideaDir, "keyframes");
    await fsp.mkdir(keyframesDir, { recursive: true });

    const isMock = this.store.config.providerMode === "mock";
    const generated: Array<{
      shotId: string;
      shotNumber: string;
      keyframe: ShotKeyframeTake;
    }> = [];
    let totalCreditsCharged = 0;
    let totalEstimatedUsd = 0;
    let hasCredits = false;

    for (const shot of selectedShots) {
      const refs = req.includeMatchedRefs ? this.resolveShotImageRefs(shot, manifest) : [];
      const compiledPrompt = this.compileShotKeyframePrompt({
        shot,
        styleBible: sbVer.data.styleBible,
        styleCtx,
        refs,
        provider: req.provider,
        includeMatchedRefs: req.includeMatchedRefs,
        customPrompt: req.customPrompts?.[shot.shotId],
      });

      const keyframeId = `kf_${randomUUID().slice(0, 8)}`;
      const safeShotNum = sanitizeCrossPlatformFileName(shot.shotNumber, 16);
      const outPath = path.join(keyframesDir, `${safeShotNum}_${keyframeId}.png`);
      const modelId = this.resolveKeyframeModelId(req.provider, req.modelId, refs.length > 0);

      let actualProvider: "renoise" | "venice" | "mock" = req.provider;
      let renoiseTaskId: string | undefined;
      let creditsCharged: number | undefined;
      let estimatedUsd: number | undefined;
      let dims: { width: number; height: number };

      if (isMock) {
        actualProvider = "mock";
        dims = await this.generateMockStillImage(outPath, req.aspectRatio);
        creditsCharged = req.provider === "renoise" ? 0 : undefined;
        estimatedUsd = 0;
      } else if (req.provider === "renoise") {
        const refMaterialIds: string[] = [];
        for (const r of refs) {
          if (r.renoiseMaterialId) {
            refMaterialIds.push(r.renoiseMaterialId);
          } else if (r.localFilePath) {
            try {
              await fsp.access(r.localFilePath);
              const uploadedRef = await this.uploadLocalFileToRenoise(r.localFilePath);
              refMaterialIds.push(uploadedRef);
            } catch {
              // 無法存取之本地檔安全略過
            }
          }
        }
        const rnRes = await this.executeRenoiseImageLive({
          modelId,
          prompt: compiledPrompt,
          aspectRatio: req.aspectRatio,
          resolution: req.resolution,
          referenceMaterialIds: refMaterialIds,
          outPath,
          label: `首幀_${shot.shotNumber}`,
        });
        renoiseTaskId = rnRes.renoiseTaskId;
        creditsCharged = rnRes.creditsCharged;
        estimatedUsd = rnRes.estimatedUsd;
        if (typeof creditsCharged === "number") {
          hasCredits = true;
          totalCreditsCharged += creditsCharged;
        }
        if (typeof estimatedUsd === "number") totalEstimatedUsd += estimatedUsd;
        dims = await this.probeImageDimensions(outPath, ASPECT_DIMENSIONS[req.aspectRatio][req.resolution]);
      } else {
        const localPaths: string[] = [];
        for (const r of refs.slice(0, 3)) {
          if (r.localFilePath) {
            try {
              await fsp.access(r.localFilePath);
              localPaths.push(r.localFilePath);
              continue;
            } catch {
              // 改由 Renoise 下載快取
            }
          }
          if (r.renoiseMaterialId) {
            const cached = await this.getOrCacheRenoiseMaterialThumb(r.renoiseMaterialId);
            localPaths.push(cached.filePath);
          }
        }
        const vnRes = await this.executeVeniceImageLive({
          modelId,
          prompt: compiledPrompt,
          aspectRatio: req.aspectRatio,
          resolution: req.resolution,
          refImagePaths: localPaths,
          outPath,
        });
        estimatedUsd = vnRes.estimatedUsd;
        totalEstimatedUsd += estimatedUsd;
        dims = await this.probeImageDimensions(outPath, ASPECT_DIMENSIONS[req.aspectRatio][req.resolution]);
      }

      const relPath = toPosixPath(path.relative(paths.root, outPath));
      const keyframe = ShotKeyframeTakeSchema.parse({
        keyframeId,
        createdAt: new Date().toISOString(),
        aspectRatio: req.aspectRatio,
        provider: actualProvider,
        modelId,
        prompt: compiledPrompt,
        filePath: outPath,
        httpUrl: this.store.buildMediaUrl(projectId, relPath),
        renoiseTaskId,
        creditsCharged,
        estimatedUsd,
        width: dims.width,
        height: dims.height,
      });

      generated.push({ shotId: shot.shotId, shotNumber: shot.shotNumber, keyframe });
    }

    // 寫回最新分鏡表版本（自動發布 idea.updated SSE）
    const genMap = new Map(generated.map((g) => [g.shotId, g.keyframe]));
    const nextShots = sbVer.data.shots.map((shot) => {
      const kf = genMap.get(shot.shotId);
      if (!kf) return shot;
      return {
        ...shot,
        aspectRatio: kf.aspectRatio,
        selectedKeyframeId: kf.keyframeId,
        keyframes: [...(shot.keyframes ?? []), kf],
      };
    });
    const nextPayload = StoryboardPayloadSchema.parse({
      ...sbVer.data,
      shots: nextShots,
    });

    const saved = await this.ideaStore.saveNewStageVersion(projectId, ideaId, {
      stage: "storyboard",
      data: nextPayload,
      author: "keyframe-wall",
      derivedFromStageVersion: sbVer.derivedFromStageVersion,
      expectedIdeaRevision: req.expectedIdeaRevision,
      summary: `視覺首幀牆產圖 ${generated.length} 鏡（${req.aspectRatio} · ${isMock ? "mock" : req.provider}）`,
    });

    return {
      generated,
      ideaRevision: saved.meta.revision,
      totalCreditsCharged: hasCredits ? Number(totalCreditsCharged.toFixed(2)) : undefined,
      totalEstimatedUsd: Number(totalEstimatedUsd.toFixed(4)),
    };
  }

  async selectShotKeyframe(
    projectId: string,
    ideaId: string,
    shotId: string,
    keyframeId: string
  ): Promise<{ shotId: string; selectedKeyframeId: string; ideaRevision: number }> {
    const sbVer = await this.ideaStore.getStageVersion<StoryboardPayload>(
      projectId,
      ideaId,
      "storyboard"
    );
    if (!sbVer) {
      throw new StudioError("NOT_FOUND", "尚未建立結構化分鏡表", 404);
    }
    const targetShot = sbVer.data.shots.find((s) => s.shotId === shotId);
    if (!targetShot) {
      throw new StudioError("NOT_FOUND", `找不到分鏡鏡次：${shotId}`, 404);
    }
    const targetKf = (targetShot.keyframes ?? []).find((k) => k.keyframeId === keyframeId);
    if (!targetKf) {
      throw new StudioError("NOT_FOUND", `找不到首幀版本：${keyframeId}`, 404);
    }

    const nextShots = sbVer.data.shots.map((s) =>
      s.shotId === shotId
        ? { ...s, selectedKeyframeId: targetKf.keyframeId, aspectRatio: targetKf.aspectRatio }
        : s
    );
    const saved = await this.ideaStore.saveNewStageVersion(projectId, ideaId, {
      stage: "storyboard",
      data: StoryboardPayloadSchema.parse({ ...sbVer.data, shots: nextShots }),
      author: "keyframe-wall",
      derivedFromStageVersion: sbVer.derivedFromStageVersion,
      summary: `切換 ${targetShot.shotNumber} 選定首幀為 ${keyframeId}`,
    });

    return {
      shotId,
      selectedKeyframeId: targetKf.keyframeId,
      ideaRevision: saved.meta.revision,
    };
  }

  async exportKeyframesToCanvas(
    projectId: string,
    ideaId: string,
    input: {
      expectedRevision: number;
      episodeId?: string;
      shotIds?: string[];
      updatedBy?: string;
    }
  ): Promise<{ canvas: CanvasState; createdNodeIds: string[] }> {
    const sbVer = await this.ideaStore.getStageVersion<StoryboardPayload>(
      projectId,
      ideaId,
      "storyboard"
    );
    if (!sbVer) {
      throw new StudioError("NOT_FOUND", "尚未建立結構化分鏡表", 404);
    }

    const filterSet =
      input.shotIds && input.shotIds.length > 0 ? new Set(input.shotIds) : null;
    const exportPairs: Array<{ shot: StoryboardShot; kf: ShotKeyframeTake }> = [];

    for (const shot of sbVer.data.shots) {
      if (filterSet && !filterSet.has(shot.shotId)) continue;
      const list = shot.keyframes ?? [];
      if (list.length === 0) continue;
      const chosen =
        (shot.selectedKeyframeId
          ? list.find((k) => k.keyframeId === shot.selectedKeyframeId)
          : undefined) ?? list[list.length - 1];
      exportPairs.push({ shot, kf: chosen });
    }

    if (exportPairs.length === 0) {
      throw new StudioError(
        "VALIDATION_ERROR",
        "選定分鏡尚未生成首幀圖片，請先執行首幀預演生成後再鋪上畫布。",
        400
      );
    }

    const ep = this.store.normalizeEpisodeId(input.episodeId);
    const curCanvas = await this.store.getCanvas(projectId, ep);
    const maxY = curCanvas.nodes.reduce((m, n) => Math.max(m, n.position.y), 40);
    const baseY = curCanvas.nodes.length > 0 ? maxY + 280 : 100;

    const upsertNodes: CanvasNode[] = [];
    const createdNodeIds: string[] = [];

    exportPairs.forEach(({ shot, kf }, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const nodeId = `node_kf_${sanitizeCrossPlatformFileName(
        shot.shotNumber,
        12
      ).toLowerCase()}_${randomUUID().slice(0, 6)}`;

      upsertNodes.push({
        id: nodeId,
        type: "asset",
        position: { x: 100 + col * 300, y: baseY + row * 250 },
        data: {
          label: `首幀 (first_frame)｜${shot.shotNumber}（${kf.aspectRatio}）`,
          assetRole: "scene",
          assetCode: `KF_${shot.shotNumber}`,
          mediaType: "image",
          filePath: kf.filePath,
          httpUrl: kf.httpUrl,
          externalRefs:
            kf.renoiseMaterialId || kf.renoiseTaskId
              ? {
                  renoiseMaterialId: kf.renoiseMaterialId,
                  renoiseTaskId: kf.renoiseTaskId,
                }
              : undefined,
        },
      });
      createdNodeIds.push(nodeId);
    });

    const patched = await this.store.patchCanvas(
      projectId,
      {
        expectedRevision: input.expectedRevision,
        episodeId: ep,
        updatedBy: input.updatedBy || "keyframe-wall",
        upsertNodes,
      },
      ep
    );

    return { canvas: patched.canvas, createdNodeIds };
  }

  // ==========================================================================
  // Pillar 2：多段 Clip 一鍵串片匯出完整單集 MP4（VPS FFmpeg 零扣費）
  // ==========================================================================

  private getAssembliesIndexFile(projectId: string): string {
    return path.join(this.store.getProjectPaths(projectId).cacheDir, "assemblies", "index.json");
  }

  async listAssemblies(projectId: string): Promise<EpisodeAssemblyRecord[]> {
    await this.store.getProjectMeta(projectId);
    const idxFile = this.getAssembliesIndexFile(projectId);
    try {
      const raw = await readJsonFile<unknown[]>(idxFile);
      return raw
        .map((item) => EpisodeAssemblyRecordSchema.parse(item))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }

  private resolveTargetAssemblyDimensions(
    firstMeta: ProbedVideoMeta,
    targetAspectRatio: AssembleEpisodeRequest["targetAspectRatio"],
    targetResolution: AssembleEpisodeRequest["targetResolution"]
  ): { width: number; height: number } {
    const firstRatio = firstMeta.width / Math.max(1, firstMeta.height);
    const ratio =
      targetAspectRatio === "21:9"
        ? 21 / 9
        : targetAspectRatio === "16:9"
        ? 16 / 9
        : targetAspectRatio === "9:16"
        ? 9 / 16
        : firstRatio;

    if (targetResolution === "match_first") {
      if (targetAspectRatio === "match_first") {
        return {
          width: ensureEven(firstMeta.width, 128, 3840),
          height: ensureEven(firstMeta.height, 128, 2160),
        };
      }
      const baseLong = Math.max(firstMeta.width, firstMeta.height, 720);
      if (ratio >= 1) {
        return {
          width: ensureEven(baseLong, 128, 3840),
          height: ensureEven(baseLong / ratio, 128, 2160),
        };
      }
      return {
        width: ensureEven(baseLong * ratio, 128, 2160),
        height: ensureEven(baseLong, 128, 3840),
      };
    }

    if (targetResolution === "1080p") {
      if (targetAspectRatio === "21:9") return { width: 1920, height: 824 };
      if (targetAspectRatio === "16:9") return { width: 1920, height: 1080 };
      if (targetAspectRatio === "9:16") return { width: 1080, height: 1920 };
      return ratio >= 1
        ? { width: ensureEven(1080 * ratio, 128, 2560), height: 1080 }
        : { width: 1080, height: ensureEven(1080 / ratio, 128, 2560) };
    }

    // 720p
    if (targetAspectRatio === "21:9") return { width: 1260, height: 540 };
    if (targetAspectRatio === "16:9") return { width: 1280, height: 720 };
    if (targetAspectRatio === "9:16") return { width: 720, height: 1280 };
    return ratio >= 1
      ? { width: ensureEven(720 * ratio, 128, 1920), height: 720 }
      : { width: 720, height: ensureEven(720 / ratio, 128, 1920) };
  }

  async assembleEpisodeVideo(
    projectId: string,
    reqRaw: AssembleEpisodeRequest
  ): Promise<EpisodeAssemblyRecord> {
    const req = AssembleEpisodeRequestSchema.parse(reqRaw);
    await this.store.getProjectMeta(projectId);
    const paths = this.store.getProjectPaths(projectId);

    // 1. 解析每段 Clip 對應之實體影片檔（驗證均位於該專案目錄內防路徑穿越）
    const resolvedClips: Array<{
      nodeId: string;
      takeId: string;
      episodeId: string;
      label: string;
      filePath: string;
      meta: ProbedVideoMeta;
    }> = [];

    const canvasCache = new Map<string, CanvasState>();
    const loadEpCanvas = async (epId: string): Promise<CanvasState> => {
      const hit = canvasCache.get(epId);
      if (hit) return hit;
      const c = await this.store.getCanvas(projectId, epId);
      canvasCache.set(epId, c);
      return c;
    };

    for (const clip of req.clips) {
      const ep = clip.episodeId
        ? this.store.normalizeEpisodeId(clip.episodeId)
        : await this.store.findEpisodeForNode(projectId, clip.nodeId);
      const canvas = await loadEpCanvas(ep);
      const node = canvas.nodes.find((n) => n.id === clip.nodeId && n.type === "result");
      if (!node || node.type !== "result") {
        throw new StudioError("NOT_FOUND", `找不到版本櫃節點：${clip.nodeId}`, 404);
      }
      const take = node.data.takes.find((t) => t.takeId === clip.takeId);
      if (!take) {
        throw new StudioError("NOT_FOUND", `找不到指定影片版本：${clip.takeId}`, 404);
      }
      if (take.mediaType !== "video") {
        throw new StudioError(
          "VALIDATION_ERROR",
          `版本 ${clip.takeId} 為 ${take.mediaType}，串片僅支援影片檔 (video)。`,
          400
        );
      }
      if (!isPathInsideDir(take.filePath, paths.root)) {
        throw new StudioError("FORBIDDEN_PATH", "拒絕存取專案目錄外的影片路徑", 403);
      }
      try {
        await fsp.access(take.filePath);
      } catch {
        throw new StudioError("NOT_FOUND", `影片實體檔不存在：${path.basename(take.filePath)}`, 404);
      }

      const meta = await this.probeVideoMeta(take.filePath);
      resolvedClips.push({
        nodeId: clip.nodeId,
        takeId: clip.takeId,
        episodeId: ep,
        label: clip.label?.trim() || node.data.label || clip.nodeId,
        filePath: take.filePath,
        meta,
      });
    }

    // 2. 計算輸出畫布尺寸並安全建立輸出路徑
    const targetDims = this.resolveTargetAssemblyDimensions(
      resolvedClips[0].meta,
      req.targetAspectRatio,
      req.targetResolution
    );
    const assembliesOutDir = path.join(paths.mastersDir, "assemblies");
    await fsp.mkdir(assembliesOutDir, { recursive: true });

    const assemblyId = `asm_${randomUUID().slice(0, 8)}`;
    const safeTitle = sanitizeCrossPlatformFileName(req.title, 40);
    const stamp = formatCompactStamp();
    const outMp4Path = path.join(assembliesOutDir, `${safeTitle}_${stamp}.mp4`);
    const posterPath = path.join(assembliesOutDir, `${safeTitle}_${stamp}_poster.jpg`);

    // 3. 組裝零 shell 注入 FFmpeg filter_complex 參數陣列
    const ffmpegArgs: string[] = ["-y"];
    for (const c of resolvedClips) {
      ffmpegArgs.push("-i", c.filePath);
    }

    const filterParts: string[] = [];
    const n = resolvedClips.length;

    for (let i = 0; i < n; i++) {
      const c = resolvedClips[i];
      const dur = c.meta.durationSec;

      let vChain =
        `[${i}:v]fps=24,` +
        `scale=${targetDims.width}:${targetDims.height}:force_original_aspect_ratio=decrease,` +
        `pad=${targetDims.width}:${targetDims.height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
        `setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS`;

      let aChain = c.meta.hasAudio
        ? `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad=whole_dur=${dur.toFixed(
            3
          )},atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS`
        : `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${dur.toFixed(
            3
          )},asetpts=PTS-STARTPTS`;

      if (req.transition === "fade_black" && n > 1) {
        const dFade = Math.min(req.transitionSec, Math.max(0.08, dur / 3));
        if (i > 0) {
          vChain += `,fade=t=in:st=0:d=${dFade.toFixed(3)}`;
          aChain += `,afade=t=in:st=0:d=${dFade.toFixed(3)}`;
        }
        if (i < n - 1) {
          const outStart = Math.max(0, dur - dFade);
          vChain += `,fade=t=out:st=${outStart.toFixed(3)}:d=${dFade.toFixed(3)}`;
          aChain += `,afade=t=out:st=${outStart.toFixed(3)}:d=${dFade.toFixed(3)}`;
        }
      }

      filterParts.push(`${vChain}[v${i}]`);
      filterParts.push(`${aChain}[a${i}]`);
    }

    let finalVLabel = "v0";
    let finalALabel = "a0";

    if (n > 1) {
      if (req.transition === "crossfade") {
        let prevV = "v0";
        let prevA = "a0";
        let accDur = resolvedClips[0].meta.durationSec;

        for (let i = 1; i < n; i++) {
          const curDur = resolvedClips[i].meta.durationSec;
          const d = Math.min(
            req.transitionSec,
            Math.max(0.08, Math.min(accDur, curDur) * 0.4)
          );
          const offset = Math.max(0.05, Number((accDur - d).toFixed(3)));
          const nextV = i === n - 1 ? "vout" : `vx${i}`;
          const nextA = i === n - 1 ? "aout" : `ax${i}`;

          filterParts.push(
            `[${prevV}][v${i}]xfade=transition=fade:duration=${d.toFixed(3)}:offset=${offset.toFixed(
              3
            )}[${nextV}]`
          );
          filterParts.push(
            `[${prevA}][a${i}]acrossfade=d=${d.toFixed(3)}:c1=tri:c2=tri[${nextA}]`
          );
          prevV = nextV;
          prevA = nextA;
          accDur = Math.max(0.1, offset + curDur);
        }
        finalVLabel = prevV;
        finalALabel = prevA;
      } else {
        // hard_cut 或 fade_black（均走 concat 零漂移串接）
        const concatInputs = resolvedClips.map((_, idx) => `[v${idx}][a${idx}]`).join("");
        filterParts.push(`${concatInputs}concat=n=${n}:v=1:a=1[vout][aout]`);
        finalVLabel = "vout";
        finalALabel = "aout";
      }
    }

    ffmpegArgs.push(
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      `[${finalVLabel}]`,
      "-map",
      `[${finalALabel}]`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outMp4Path
    );

    await runMediaTool(this.store.config.ffmpegPath, ffmpegArgs, {
      timeoutMs: 10 * 60 * 1000,
    });

    // 4. 驗證輸出 MP4 並抽封面海報圖
    const [outStat, outMeta] = await Promise.all([
      fsp.stat(outMp4Path),
      this.probeVideoMeta(outMp4Path),
    ]);

    let posterUrl: string | undefined;
    try {
      const seekSec = Math.min(0.6, Math.max(0, outMeta.durationSec * 0.15)).toFixed(2);
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-ss",
        seekSec,
        "-i",
        outMp4Path,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(720,iw)':-2",
        "-q:v",
        "3",
        posterPath,
      ]);
      const posterRel = toPosixPath(path.relative(paths.root, posterPath));
      posterUrl = this.store.buildMediaUrl(projectId, posterRel);
    } catch {
      posterUrl = undefined;
    }

    const mp4Rel = toPosixPath(path.relative(paths.root, outMp4Path));
    const record = EpisodeAssemblyRecordSchema.parse({
      assemblyId,
      projectId,
      episodeId: req.episodeId
        ? this.store.normalizeEpisodeId(req.episodeId)
        : resolvedClips[0].episodeId || "default",
      title: req.title.trim(),
      createdAt: new Date().toISOString(),
      transition: req.transition,
      transitionSec: req.transitionSec,
      targetAspectRatio: req.targetAspectRatio,
      targetResolution: req.targetResolution,
      clipCount: resolvedClips.length,
      totalDurationSec: Number(outMeta.durationSec.toFixed(2)),
      width: outMeta.width,
      height: outMeta.height,
      sizeBytes: outStat.size,
      filePath: outMp4Path,
      httpUrl: this.store.buildMediaUrl(projectId, mp4Rel),
      posterUrl,
      clips: resolvedClips.map((c) => ({
        nodeId: c.nodeId,
        takeId: c.takeId,
        episodeId: c.episodeId,
        label: c.label,
        durationSec: Number(c.meta.durationSec.toFixed(2)),
      })),
    });

    await this.store.withProjectLock(projectId, async () => {
      const existing = await this.listAssemblies(projectId);
      const next = [record, ...existing.filter((x) => x.assemblyId !== record.assemblyId)];
      await writeJsonAtomic(this.getAssembliesIndexFile(projectId), next);
    });

    this.eventBus.publish(projectId, "project.updated", {
      action: "assembly_created",
      assemblyId: record.assemblyId,
    });

    return record;
  }

  async deleteAssembly(
    projectId: string,
    assemblyId: string
  ): Promise<EpisodeAssemblyRecord[]> {
    const safeId = String(assemblyId || "").trim();
    if (!SAFE_ASSEMBLY_ID_RE.test(safeId) || path.basename(safeId) !== safeId) {
      throw new StudioError("VALIDATION_ERROR", `無效的 assemblyId：${assemblyId}`, 400);
    }
    const paths = this.store.getProjectPaths(projectId);

    return this.store.withProjectLock(projectId, async () => {
      const current = await this.listAssemblies(projectId);
      const target = current.find((a) => a.assemblyId === safeId);
      if (!target) {
        throw new StudioError("NOT_FOUND", `找不到單集串片紀錄：${safeId}`, 404);
      }

      // 僅刪除確實落於 04_成品母帶 內的成片與封面檔
      if (isPathInsideDir(target.filePath, paths.mastersDir)) {
        await fsp.unlink(target.filePath).catch(() => undefined);
        const derivedPoster = target.filePath.replace(/\.mp4$/i, "_poster.jpg");
        if (isPathInsideDir(derivedPoster, paths.mastersDir)) {
          await fsp.unlink(derivedPoster).catch(() => undefined);
        }
      }

      const next = current.filter((a) => a.assemblyId !== safeId);
      await writeJsonAtomic(this.getAssembliesIndexFile(projectId), next);

      this.eventBus.publish(projectId, "project.updated", {
        action: "assembly_deleted",
        assemblyId: safeId,
      });

      return next;
    });
  }

  // ==========================================================================
  // Pillar 3：雙庫角色＋道具合圖減負（Renoise 角色產品庫 × VPS 本機庫）
  // ==========================================================================

  private parseSubjectsPayload(
    structured: Record<string, unknown> | null,
    rawText: string
  ): RenoiseSubjectItem[] {
    let rawList: unknown[] = [];
    if (structured) {
      if (Array.isArray(structured.items)) rawList = structured.items;
      else if (Array.isArray(structured.subjects)) rawList = structured.subjects;
      else if (Array.isArray(structured.results)) rawList = structured.results;
    }
    if (rawList.length === 0 && rawText.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(rawText);
        if (Array.isArray(parsed)) rawList = parsed;
      } catch {
        // ignore
      }
    }

    const items: RenoiseSubjectItem[] = [];
    for (const entry of rawList) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Record<string, unknown>;
      const ref = String(obj.ref ?? obj.subjectRef ?? obj.id ?? "").trim();
      const name = String(obj.name ?? obj.title ?? ref).trim();
      if (!ref || !name) continue;
      const kind: RenoiseSubjectKind = obj.kind === "product" ? "product" : "character";
      const rawPhotos = Array.isArray(obj.photos)
        ? obj.photos
        : Array.isArray(obj.images)
        ? obj.images
        : [];
      const photos = rawPhotos
        .map((p) => {
          if (typeof p === "string") return normalizeOptionalMaterialRef(p) ?? p.trim();
          if (p && typeof p === "object") {
            const pObj = p as Record<string, unknown>;
            const val = String(pObj.ref ?? pObj.materialId ?? pObj.id ?? "");
            return normalizeOptionalMaterialRef(val) ?? val.trim();
          }
          return "";
        })
        .filter(Boolean);

      let voice: string | null = null;
      if (typeof obj.voice === "string" && obj.voice.trim()) {
        voice = normalizeOptionalMaterialRef(obj.voice) ?? obj.voice.trim();
      } else if (obj.voice && typeof obj.voice === "object") {
        const vRef = (obj.voice as Record<string, unknown>).ref;
        if (typeof vRef === "string" && vRef.trim()) {
          voice = normalizeOptionalMaterialRef(vRef) ?? vRef.trim();
        }
      }

      items.push(
        RenoiseSubjectItemSchema.parse({
          ref,
          kind,
          owner: typeof obj.owner === "string" && obj.owner ? obj.owner : "me",
          name,
          description: typeof obj.description === "string" ? obj.description : "",
          photos,
          voice,
        })
      );
    }
    return items;
  }

  async listRenoiseSubjects(
    params: { ids?: string[]; kind?: RenoiseSubjectKind; query?: string; limit?: number } = {}
  ): Promise<{ items: RenoiseSubjectItem[]; rawText?: string }> {
    const safeLimit =
      typeof params.limit === "number" && Number.isFinite(params.limit)
        ? Math.max(1, Math.min(20, Math.floor(params.limit)))
        : undefined;

    if (this.store.config.providerMode === "mock") {
      let filtered = [...MOCK_RENOISE_SUBJECTS];
      if (Array.isArray(params.ids) && params.ids.length > 0) {
        const idSet = new Set(params.ids.map((id) => id.trim().toLowerCase()));
        filtered = filtered.filter((s) => {
          const clean = s.ref.replace(/^subject:/i, "").toLowerCase();
          return idSet.has(clean) || idSet.has(s.ref.toLowerCase());
        });
      } else {
        if (params.kind) {
          filtered = filtered.filter((s) => s.kind === params.kind);
        }
        if (params.query && params.query.trim()) {
          const q = params.query.trim().toLowerCase();
          filtered = filtered.filter(
            (s) =>
              s.name.toLowerCase().includes(q) ||
              s.description.toLowerCase().includes(q) ||
              s.ref.toLowerCase().includes(q)
          );
        }
      }
      if (typeof safeLimit === "number") {
        filtered = filtered.slice(0, safeLimit);
      }
      return {
        items: filtered,
        rawText: "MOCK 模式：回傳本地測試角色與道具庫資料（未呼叫外部 API）。",
      };
    }

    const res = await this.renoiseClient.searchSubjects({
      ...params,
      limit: safeLimit,
    });
    const items = this.parseSubjectsPayload(res.structured, res.rawText);
    return { items, rawText: res.rawText || undefined };
  }

  async mutateRenoiseSubjects(
    subjects: Array<Record<string, unknown>>
  ): Promise<{ result: unknown; items: RenoiseSubjectItem[] }> {
    if (!Array.isArray(subjects) || subjects.length === 0) {
      throw new StudioError("VALIDATION_ERROR", "請至少提供 1 筆要建立或更新的角色／產品資料。", 400);
    }

    if (this.store.config.providerMode === "mock") {
      const items = subjects.map((s, idx) =>
        RenoiseSubjectItemSchema.parse({
          ref:
            typeof s.ref === "string" && s.ref.trim()
              ? s.ref.trim()
              : `subject:mock_created_${randomUUID().slice(0, 6)}_${idx}`,
          kind: s.kind === "product" ? "product" : "character",
          owner: "me",
          name: typeof s.name === "string" && s.name.trim() ? s.name.trim() : `Mock 主體 ${idx + 1}`,
          description: typeof s.description === "string" ? s.description : "",
          photos: Array.isArray(s.photos)
            ? s.photos.filter((x): x is string => typeof x === "string")
            : [],
          voice: typeof s.voice === "string" ? s.voice : null,
        })
      );
      return {
        result: { mock: true, count: items.length, items },
        items,
      };
    }

    const res = await this.renoiseClient.createSubjects(subjects);
    const items = this.parseSubjectsPayload(res.structured, res.rawText);
    return {
      result: res.structured ?? { rawText: res.rawText },
      items,
    };
  }

  private async fetchRenoiseMaterialDownloadUrl(
    ref: string,
    numericId: string
  ): Promise<string | undefined> {
    // 優先嘗試 download_results（依序嘗試 materialIds 與 refs），再降級 search_media
    const attempts: Array<() => Promise<{ structured: Record<string, unknown> | null; rawText: string }>> = [
      () =>
        this.renoiseClient.callToolDetailed("download_results", {
          materialIds: [Number(numericId)],
        }),
      () =>
        this.renoiseClient.callToolDetailed("download_results", {
          refs: [ref],
        }),
      () =>
        this.renoiseClient.searchMedia({
          query: numericId,
          source: "material",
          limit: 8,
        }),
    ];

    for (const run of attempts) {
      try {
        const res = await run();
        const st = res.structured;
        if (st) {
          if (typeof st.curl === "string") {
            const u = extractUrlsFromText(st.curl)[0];
            if (u) return u;
          }
          const lists = [st.files, st.items, st.results, st.materials];
          for (const candidate of lists) {
            if (!Array.isArray(candidate)) continue;
            for (const entry of candidate) {
              if (!entry || typeof entry !== "object") continue;
              const obj = entry as Record<string, unknown>;
              const entryRef = String(obj.ref ?? obj.materialId ?? obj.id ?? "");
              if (entryRef && !entryRef.includes(numericId) && candidate.length > 1) {
                continue;
              }
              const urlVal =
                obj.downloadUrl ?? obj.url ?? obj.imageUrl ?? obj.previewUrl ?? obj.thumbnailUrl;
              if (typeof urlVal === "string" && /^https?:\/\//i.test(urlVal)) {
                return urlVal;
              }
            }
          }
        }
        const fromText = extractUrlsFromText(res.rawText)[0];
        if (fromText) return fromText;
      } catch {
        // 嘗試下一個相容策略
      }
    }
    return undefined;
  }

  /**
   * 取得或產生 Renoise material 360px JPG 縮圖快取（嚴格正則白名單防路徑穿越）
   */
  async getOrCacheRenoiseMaterialThumb(
    materialRef: string
  ): Promise<{ filePath: string; contentType: string }> {
    const { ref, numericId } = parseStrictMaterialRef(materialRef);
    const cacheDir = path.join(this.store.config.dataDir, "_renoise_thumb_cache");
    await fsp.mkdir(cacheDir, { recursive: true });
    const thumbPath = path.join(cacheDir, `mat_${numericId}_360.jpg`);

    try {
      const st = await fsp.stat(thumbPath);
      if (st.isFile() && st.size > 256) {
        return { filePath: thumbPath, contentType: "image/jpeg" };
      }
    } catch {
      // 快取未命中
    }

    const tmpThumb = path.join(cacheDir, `mat_${numericId}_${randomUUID().slice(0, 6)}.jpg`);

    if (this.store.config.providerMode === "mock") {
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=0x17171B:s=360x480:d=1",
        "-vf",
        "drawbox=x=12:y=12:w=336:h=456:color=0xE2BE5B@0.85:t=2",
        "-frames:v",
        "1",
        "-q:v",
        "3",
        tmpThumb,
      ]);
      await fsp.rename(tmpThumb, thumbPath);
      return { filePath: thumbPath, contentType: "image/jpeg" };
    }

    const url = await this.fetchRenoiseMaterialDownloadUrl(ref, numericId);
    if (!url) {
      throw new StudioError("NOT_FOUND", `無法取得 Renoise 素材 ${ref} 的縮圖下載連結`, 404);
    }

    const res = await fetch(url);
    if (!res.ok) {
      throw new StudioError(
        "PROVIDER_ERROR",
        `下載 Renoise 素材 ${ref} 失敗 (${res.status})`,
        502
      );
    }
    const rawBuf = Buffer.from(await res.arrayBuffer());
    if (rawBuf.byteLength < 128) {
      throw new StudioError("PROVIDER_ERROR", `Renoise 素材 ${ref} 圖片資料異常`, 502);
    }

    const rawTmp = path.join(cacheDir, `mat_${numericId}_raw_${randomUUID().slice(0, 6)}.bin`);
    await fsp.writeFile(rawTmp, rawBuf);
    try {
      await runMediaTool(this.store.config.ffmpegPath, [
        "-y",
        "-i",
        rawTmp,
        "-vf",
        "scale='min(360,iw)':-2",
        "-frames:v",
        "1",
        "-q:v",
        "4",
        tmpThumb,
      ]);
      await fsp.rename(tmpThumb, thumbPath);
    } finally {
      await fsp.unlink(rawTmp).catch(() => undefined);
    }

    return { filePath: thumbPath, contentType: "image/jpeg" };
  }

  private async downloadRenoiseMaterialOriginal(materialRef: string): Promise<string> {
    const { ref, numericId } = parseStrictMaterialRef(materialRef);
    const cacheDir = path.join(this.store.config.dataDir, "_renoise_thumb_cache");
    await fsp.mkdir(cacheDir, { recursive: true });
    const origPath = path.join(cacheDir, `mat_${numericId}_orig.png`);

    try {
      const st = await fsp.stat(origPath);
      if (st.isFile() && st.size > 256) return origPath;
    } catch {
      // 未快取
    }

    const url = await this.fetchRenoiseMaterialDownloadUrl(ref, numericId);
    if (!url) {
      // 若無法取得原圖連結，降級使用已快取縮圖
      const fallback = await this.getOrCacheRenoiseMaterialThumb(ref);
      return fallback.filePath;
    }
    const res = await fetch(url);
    if (!res.ok) {
      const fallback = await this.getOrCacheRenoiseMaterialThumb(ref);
      return fallback.filePath;
    }
    const rawBuf = Buffer.from(await res.arrayBuffer());
    const tmp = path.join(cacheDir, `mat_${numericId}_orig_${randomUUID().slice(0, 6)}.png`);
    await fsp.writeFile(tmp, rawBuf);
    await fsp.rename(tmp, origPath);
    return origPath;
  }

  private getCompositesIndexFile(projectId: string): string {
    return path.join(this.store.getProjectPaths(projectId).cacheDir, "composites", "index.json");
  }

  async listComposites(projectId: string): Promise<CompositeResultRecord[]> {
    await this.store.getProjectMeta(projectId);
    const idxFile = this.getCompositesIndexFile(projectId);
    try {
      const raw = await readJsonFile<unknown[]>(idxFile);
      return raw
        .map((item) => CompositeResultRecordSchema.parse(item))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch {
      return [];
    }
  }

  private allocateCompositeAssetCode(
    manifest: Manifest,
    role: "character" | "prop" | "scene",
    hasMixedProp: boolean
  ): string {
    const prefix =
      role === "prop" ? "P" : role === "scene" ? "S" : hasMixedProp ? "CP" : "C";
    const used = new Set(
      manifest.assets.map((a) => (a.assetCode || "").toUpperCase()).filter(Boolean)
    );
    let maxNum = 0;
    const re = new RegExp(`^${prefix}(\\d+)$`, "i");
    for (const code of used) {
      const m = code.match(re);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let nextNum = maxNum + 1;
    let candidate = `${prefix}${String(nextNum).padStart(2, "0")}`;
    while (used.has(candidate)) {
      nextNum++;
      candidate = `${prefix}${String(nextNum).padStart(2, "0")}`;
    }
    return candidate;
  }

  async quoteComposite(
    projectId: string,
    reqRaw: CompositeQuoteRequest
  ): Promise<CompositeQuoteResponse> {
    const req = CompositeQuoteRequestSchema.parse(reqRaw);
    const manifest = await this.store.getManifest(projectId);
    const assetById = new Map(manifest.assets.map((a) => [a.assetId, a]));

    const warnings: string[] = [];
    const isMock = this.store.config.providerMode === "mock";

    for (let i = 0; i < req.slots.length; i++) {
      const slot = req.slots[i];
      if (slot.source === "vps_asset") {
        if (!slot.localAssetId || !assetById.has(slot.localAssetId)) {
          throw new StudioError(
            "NOT_FOUND",
            `合圖槽位 #${i + 1} 找不到對應的 VPS 本機資產：${slot.localAssetId || "(空)"}`,
            404
          );
        }
      } else if (slot.source === "renoise_material") {
        parseStrictMaterialRef(slot.renoiseMaterialId || "");
      } else if (slot.source === "renoise_subject") {
        if (!slot.renoiseMaterialId && !slot.renoiseSubjectRef) {
          throw new StudioError(
            "VALIDATION_ERROR",
            `合圖槽位 #${i + 1} 缺少 Renoise 角色／產品 ref 或圖片 materialId。`,
            400
          );
        }
      }
    }

    const modelId =
      req.modelId?.trim() ||
      (req.provider === "renoise" ? "seedream-5-5-cn" : "seedream-v5-5-edit");

    if (req.provider === "venice" && req.slots.length > 3) {
      warnings.push(
        `您選了 ${req.slots.length} 張參考槽位，Venice Multi-Edit 單次上限 3 張，執行時將取前 3 槽。`
      );
    }
    if (isMock) {
      warnings.push("目前伺服器為 MOCK 零扣費模式：執行合圖將產出對應畫幅測試圖並完整演練入庫流程。");
    }

    let estimatedCredits =
      req.provider === "renoise" ? (req.resolution === "2k" ? 10 : 7) : undefined;
    let estimatedUsd =
      req.provider === "renoise"
        ? Number(((estimatedCredits ?? 7) * USD_PER_CREDIT).toFixed(4))
        : 0.05;

    // LIVE + Renoise：免費只讀估價
    if (!isMock && req.provider === "renoise") {
      try {
        const est = await this.renoiseClient.callToolDetailed("estimate_cost", {
          tasks: [
            {
              model: modelId,
              prompt: req.prompt,
              ratio: req.aspectRatio,
              resolution: req.resolution,
            },
          ],
        });
        if (est.structured && typeof est.structured.estimatedCredit === "number") {
          estimatedCredits = est.structured.estimatedCredit;
          estimatedUsd = Number((estimatedCredits * USD_PER_CREDIT).toFixed(4));
          if (est.structured.sufficient === false) {
            warnings.unshift(
              `⚠️ Renoise 帳戶餘額不足！本次預估 ${estimatedCredits} 積分，餘額 ${String(
                est.structured.balance ?? 0
              )} 積分。`
            );
          }
        }
      } catch {
        warnings.push("Renoise 即時免費估價暫無法取得，已使用標準費率估算。");
      }
    }

    return {
      provider: req.provider,
      modelId,
      aspectRatio: req.aspectRatio,
      resolution: req.resolution,
      slotCount: req.slots.length,
      estimatedCredits,
      estimatedUsd,
      warnings,
    };
  }

  async runComposite(
    projectId: string,
    reqRaw: CompositeRunRequest
  ): Promise<{ composite: CompositeResultRecord; asset: AssetRecord; canvas?: CanvasState }> {
    const req = CompositeRunRequestSchema.parse(reqRaw);
    const manifest = await this.store.getManifest(projectId);
    const assetById = new Map(manifest.assets.map((a) => [a.assetId, a]));

    if (req.renoiseSubjectAction === "append_photos" && !req.renoiseSubjectRef?.trim()) {
      throw new StudioError(
        "VALIDATION_ERROR",
        "選擇「追加附圖至既有 Renoise 項目」時，必須指定 renoiseSubjectRef。",
        400
      );
    }

    // 1. 解析所有雙庫合圖槽位（優先以 UUID 精準查詢單一 Subject，避免超過 search_subjects limit<=20 上限）
    let cachedSubjects: RenoiseSubjectItem[] | null = null;
    const ensureSubjects = async () => {
      if (!cachedSubjects) {
        const list = await this.listRenoiseSubjects({ limit: 20 });
        cachedSubjects = list.items;
      }
      return cachedSubjects;
    };
    const findSubjectByRef = async (ref: string): Promise<RenoiseSubjectItem | undefined> => {
      const target = ref.trim();
      const uuidMatch = target.match(
        /^(?:subject:)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/
      );
      if (uuidMatch) {
        try {
          const direct = await this.listRenoiseSubjects({ ids: [uuidMatch[1]], limit: 1 });
          if (direct.items[0]) return direct.items[0];
        } catch {
          // 若遠端不接受該 UUID 格式則退回清單查找
        }
      }
      const allSubs = await ensureSubjects();
      return allSubs.find((s) => s.ref === target);
    };

    const resolvedSlots: Array<{
      slotRole: string;
      label: string;
      renoiseMaterialId?: string;
      localFilePath?: string;
    }> = [];

    for (let i = 0; i < req.slots.length; i++) {
      const slot = req.slots[i];
      if (slot.source === "vps_asset") {
        const asset = slot.localAssetId ? assetById.get(slot.localAssetId) : undefined;
        if (!asset) {
          throw new StudioError(
            "NOT_FOUND",
            `找不到槽位 #${i + 1} 的 VPS 本機資產：${slot.localAssetId || "(空)"}`,
            404
          );
        }
        resolvedSlots.push({
          slotRole: slot.slotRole,
          label: slot.label || asset.label,
          renoiseMaterialId: normalizeOptionalMaterialRef(asset.externalRefs?.renoiseMaterialId),
          localFilePath: asset.absolutePath,
        });
      } else if (slot.source === "renoise_material") {
        const parsed = parseStrictMaterialRef(slot.renoiseMaterialId || "");
        resolvedSlots.push({
          slotRole: slot.slotRole,
          label: slot.label || parsed.ref,
          renoiseMaterialId: parsed.ref,
        });
      } else {
        // renoise_subject
        let matRef = normalizeOptionalMaterialRef(slot.renoiseMaterialId);
        let label = slot.label;
        if (!matRef && slot.renoiseSubjectRef) {
          const matched = await findSubjectByRef(slot.renoiseSubjectRef);
          if (matched) {
            label = label || matched.name;
            if (matched.photos[0]) {
              matRef = normalizeOptionalMaterialRef(matched.photos[0]);
            }
          }
        }
        if (!matRef) {
          throw new StudioError(
            "VALIDATION_ERROR",
            `槽位 #${i + 1}（Renoise 角色／產品）缺少有效圖片 materialId。`,
            400
          );
        }
        resolvedSlots.push({
          slotRole: slot.slotRole,
          label: label || matRef,
          renoiseMaterialId: matRef,
        });
      }
    }

    // 2. 產出合圖至暫存路徑
    const paths = this.store.getProjectPaths(projectId);
    const tmpDir = path.join(paths.cacheDir, "composites", "_tmp");
    await fsp.mkdir(tmpDir, { recursive: true });
    const compositeId = `cmp_${randomUUID().slice(0, 8)}`;
    const tmpOutPath = path.join(tmpDir, `${compositeId}.png`);

    const isMock = this.store.config.providerMode === "mock";
    const modelId =
      req.modelId?.trim() ||
      (req.provider === "renoise" ? "seedream-5-5-cn" : "seedream-v5-5-edit");

    let actualProvider: "renoise" | "venice" | "mock" = req.provider;
    let renoiseTaskId: string | undefined;
    let creditsCharged: number | undefined;
    let estimatedUsd: number | undefined;
    let dims: { width: number; height: number };

    try {
      if (isMock) {
        actualProvider = "mock";
        dims = await this.generateMockStillImage(tmpOutPath, req.aspectRatio, "0xE2BE5B");
        creditsCharged = req.provider === "renoise" ? 0 : undefined;
        estimatedUsd = 0;
      } else if (req.provider === "renoise") {
        const refIds: string[] = [];
        const roleLabels: string[] = [];
        for (const s of resolvedSlots) {
          let matId = s.renoiseMaterialId;
          if (!matId && s.localFilePath) {
            matId = await this.uploadLocalFileToRenoise(s.localFilePath);
          }
          if (matId) {
            refIds.push(matId);
            roleLabels.push(`@${matId}（${s.slotRole}:${s.label}）`);
          }
        }
        const compositePrompt = `${
          roleLabels.length > 0 ? `合圖主體與道具鎖定：${roleLabels.join("、")}。\n` : ""
        }${req.prompt.trim()}\n單一完整定妝圖，無任何文字、字幕或浮水印。`;

        const rnRes = await this.executeRenoiseImageLive({
          modelId,
          prompt: compositePrompt,
          aspectRatio: req.aspectRatio,
          resolution: req.resolution,
          referenceMaterialIds: refIds,
          outPath: tmpOutPath,
          label: `合圖_${req.outputName}`,
        });
        renoiseTaskId = rnRes.renoiseTaskId;
        creditsCharged = rnRes.creditsCharged;
        estimatedUsd = rnRes.estimatedUsd;
        dims = await this.probeImageDimensions(
          tmpOutPath,
          ASPECT_DIMENSIONS[req.aspectRatio][req.resolution]
        );
      } else {
        const localPaths: string[] = [];
        for (const s of resolvedSlots.slice(0, 3)) {
          if (s.localFilePath) {
            localPaths.push(s.localFilePath);
          } else if (s.renoiseMaterialId) {
            const downloaded = await this.downloadRenoiseMaterialOriginal(s.renoiseMaterialId);
            localPaths.push(downloaded);
          }
        }
        const vnRes = await this.executeVeniceImageLive({
          modelId,
          prompt: `${req.prompt.trim()}\n單一完整定妝圖，無任何文字、字幕或浮水印。`,
          aspectRatio: req.aspectRatio,
          resolution: req.resolution,
          refImagePaths: localPaths,
          outPath: tmpOutPath,
        });
        estimatedUsd = vnRes.estimatedUsd;
        dims = await this.probeImageDimensions(
          tmpOutPath,
          ASPECT_DIMENSIONS[req.aspectRatio][req.resolution]
        );
      }

      const fileBuffer = await fsp.readFile(tmpOutPath);

      // 3. 選擇性同步寫回 Renoise 雲端角色／產品庫（雙向入庫）
      let savedMaterialId: string | undefined;
      let savedSubjectRef: string | undefined;

      if (req.renoiseSubjectAction !== "none") {
        if (isMock) {
          savedMaterialId = `material:${990100 + Math.floor(Math.random() * 800)}`;
          savedSubjectRef =
            req.renoiseSubjectAction === "append_photos"
              ? req.renoiseSubjectRef!.trim()
              : `subject:mock_cmp_${randomUUID().slice(0, 6)}`;
        } else {
          // 先取得此合圖的 Renoise 永久 material:<ID>
          if (renoiseTaskId) {
            const taskNumMatch = renoiseTaskId.match(/(\d+)/);
            const saveRes = await this.renoiseClient.saveResultAsMaterial({
              taskId: taskNumMatch ? Number(taskNumMatch[1]) : renoiseTaskId,
              name: req.outputName.trim().slice(0, 255),
            });
            savedMaterialId = this.extractFirstMaterialRef(saveRes.structured, saveRes.rawText);
          }
          if (!savedMaterialId) {
            savedMaterialId = await this.uploadLocalFileToRenoise(tmpOutPath);
          }

          if (req.renoiseSubjectAction === "create") {
            const mutated = await this.mutateRenoiseSubjects([
              {
                action: "create",
                kind: req.renoiseSubjectKind,
                name: req.outputName.trim().slice(0, 64),
                description: (
                  req.renoiseSubjectDescription?.trim() || req.prompt.trim().slice(0, 300)
                ).slice(0, 2000),
                photos: [savedMaterialId],
              },
            ]);
            savedSubjectRef = mutated.items[0]?.ref;
          } else if (req.renoiseSubjectAction === "append_photos") {
            const targetRef = req.renoiseSubjectRef!.trim();
            const existing = await findSubjectByRef(targetRef);
            const nextPhotos = Array.from(
              new Set([...(existing?.photos ?? []), savedMaterialId])
            );
            const mutated = await this.mutateRenoiseSubjects([
              {
                action: "update",
                ref: targetRef,
                photos: nextPhotos,
              },
            ]);
            savedSubjectRef = mutated.items[0]?.ref ?? targetRef;
          }
        }
      }

      // 4. 自動分配資產編碼（CPxx / Cxx / Pxx / Sxx）並註冊回 VPS 專案資產庫（manifest.json）
      const hasMixedProp =
        req.saveAssetRole === "character" &&
        req.slots.some((s) => s.slotRole === "prop" || s.slotRole === "costume");
      const assetCode = this.allocateCompositeAssetCode(
        manifest,
        req.saveAssetRole,
        hasMixedProp
      );
      const safeOutFileName = `${sanitizeCrossPlatformFileName(req.outputName, 44)}_${formatCompactStamp()}.png`;

      const reg = await this.store.registerAsset({
        projectId,
        fileBuffer,
        originalFileName: safeOutFileName,
        label: req.outputName.trim(),
        assetRole: req.saveAssetRole,
        assetCode,
        mediaType: "image",
        renoiseMaterialId: savedMaterialId,
        addToCanvas: req.addToCanvas,
        episodeId: req.episodeId,
        updatedBy: "production-composite",
      });

      const canvas = req.addToCanvas
        ? await this.store.getCanvas(projectId, req.episodeId)
        : undefined;

      const composite = CompositeResultRecordSchema.parse({
        compositeId,
        createdAt: new Date().toISOString(),
        outputName: req.outputName.trim(),
        aspectRatio: req.aspectRatio,
        provider: actualProvider,
        modelId,
        prompt: req.prompt.trim(),
        creditsCharged,
        estimatedUsd,
        assetId: reg.asset.assetId,
        assetCode,
        assetRole: req.saveAssetRole,
        filePath: reg.asset.absolutePath,
        httpUrl: reg.asset.httpUrl,
        width: dims.width,
        height: dims.height,
        renoiseTaskId,
        renoiseMaterialId: savedMaterialId,
        renoiseSubjectRef: savedSubjectRef,
        canvasNodeId: reg.nodeId,
        slots: req.slots,
      });

      await this.store.withProjectLock(projectId, async () => {
        const existing = await this.listComposites(projectId);
        const next = [composite, ...existing.filter((c) => c.compositeId !== composite.compositeId)];
        await writeJsonAtomic(this.getCompositesIndexFile(projectId), next);
      });

      this.eventBus.publish(projectId, "project.updated", {
        action: "composite_created",
        compositeId: composite.compositeId,
        assetId: reg.asset.assetId,
      });

      return { composite, asset: reg.asset, canvas };
    } finally {
      await fsp.unlink(tmpOutPath).catch(() => undefined);
    }
  }
}
